"""Measure V8 compiler output for the audited private Wasm arithmetic functions."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import platform
import re
import runpy
import subprocess
from tempfile import TemporaryDirectory

ROOT = Path(__file__).resolve().parents[1]
routing = runpy.run_path(str(ROOT / "wasm/check-draft-routing.py"))
FLAGS = "--no-wasm-lazy-compilation --wasm-num-compilation-tasks=1 --print-wasm-code"


def closure(roots, names, offsets, text):
    # Function indices include imported functions; CODE offsets do not.
    labels = list(re.finditer(r"(?m)^([0-9a-f]+) <[^>\n]*>:$", text))[1:]
    bodies = {}
    for i, label in enumerate(labels):
        if int(label[1], 16) != offsets[i]:
            raise ValueError("Wasm disassembly and linker map disagree")
        end = labels[i + 1].start() if i + 1 < len(labels) else len(text)
        bodies[len(names) - len(labels) + i] = text[label.end():end]
    seen, imports, indirect = set(), set(), {}
    todo = [names.index(name) for name in roots]
    while todo:
        i = todo.pop()
        if i in seen or i in imports:
            continue
        if i not in bodies:
            imports.add(i)
            continue
        seen.add(i)
        calls = re.findall(r"(?m)^\s*[0-9a-f]+:\s+((?:return_)?call\w*)\s+([^\s#]+)", bodies[i])
        for op, target in calls:
            if op in ("call", "return_call") and target.isdecimal() and int(target) < len(names):
                todo.append(int(target))
            else:
                indirect[i] = indirect.get(i, 0) + 1
    return seen, sorted(imports), dict(sorted(indirect.items()))


def compiler_rows(chrome, module, tier, flag, wanted, names):
    with TemporaryDirectory() as scratch:
        folder = Path(scratch)
        page = folder / "compile.html"
        # Synchronous compilation, one page and one module. No imports instantiated,
        # ballots processed, runtime memory sampled or code addresses retained.
        page.write_text('<html><body><output></output><script>'
                        'const b=Uint8Array.from(atob("' + base64.b64encode(module).decode() +
                        '"), c=>c.charCodeAt(0));new WebAssembly.Module(b);'
                        'document.querySelector("output").textContent="compiled "+b.length;'
                        'document.currentScript.remove()</script></body></html>')
        result = subprocess.run([chrome, "--disable-background-networking", "--no-first-run",
                                 "--user-data-dir=" + str(folder / "profile"), "--js-flags=" + FLAGS + " " + flag,
                                 "--dump-dom", page.as_uri()], capture_output=True, text=True,
                                check=True, timeout=120)
    completed = f"<output>compiled {len(module)}</output>"
    if completed not in result.stdout:
        raise ValueError("Browser did not report successful module compilation")
    # Some shell builds interleave the DOM dump with a renderer's stdout.
    log = re.sub(r"<html>.*?</html>\n?", "", result.stdout, flags=re.S)
    rows = {}
    for body in re.findall(r"--- WebAssembly code ---\n(.*?)--- End code ---", log, re.S):
        header = re.search(rf"(?m)^index: (\d+)\nkind: wasm function\ncompiler: {tier}\n", body)
        if not header or int(header[1]) not in wanted:
            continue
        i = int(header[1])
        size = re.search(r"(?m)^Instructions \(size = (\d+), [^\n]+\)\n", body)
        if not size or i in rows or int(size[1]) < 1:
            raise ValueError(f"Incomplete or repeated compiler record for {names[i]}")
        instruction_rows = re.findall(r"(?m)^\s*0x[0-9a-f]+\s+[0-9a-f]+\s+\S+", body)
        rows[i] = {"instructionBytes": int(size[1]), "disassemblyRows": len(instruction_rows)}
    if set(rows) != wanted:
        raise ValueError("Missing compiler records: " + str(sorted(wanted - set(rows))))
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("draft", "map", "objdump", "chrome"):
        parser.add_argument(arg, type=Path)
    args = parser.parse_args()
    module = args.draft.read_bytes()
    sha = hashlib.sha256(module).hexdigest()
    symbols = routing["read_map"](args.map, sha)
    disassembly = subprocess.check_output(
        [args.objdump, "-d", "--no-show-raw-insn", "-"], input=module).decode()
    routing["check_memory"](module, symbols)
    routing["check"](module, symbols, disassembly)
    names, offsets = routing["index"](module, symbols)
    kernels = [routing["EXP"], routing["HACL"] + "mul", routing["HACL"] + "mod_precomp"]
    helpers, imports, indirect = closure(kernels, names, offsets, disassembly)
    # The routing gate already establishes that all imports are functions.
    _, pos, _ = routing["section"](module, symbols, "IMPORT", 2)
    count, pos = routing["uint"](module, pos)
    imported = {}
    for i in range(count):
        pair = []
        for _ in range(2):
            length, pos = routing["uint"](module, pos)
            pair.append(module[pos:pos + length].decode())
            pos += length
        _, pos = routing["uint"](module, pos + 1)
        if i in imports:
            imported[i] = ".".join(pair)
    routed = {names.index(name) for name in routing["ROUTES"]}
    wanted = helpers | routed

    version = subprocess.check_output([args.chrome, "--version"], text=True).strip()
    installed = ROOT / "tests/node_modules/playwright-core"
    lock = json.loads((ROOT / "tests/package-lock.json").read_text())
    playwright = lock["packages"]["node_modules/playwright-core"]["version"]
    if json.loads((installed / "package.json").read_text())["version"] != playwright:
        raise ValueError("Playwright installation differs from the project lock")
    pin = json.loads((installed / "browsers.json").read_text())
    shell, = [b for b in pin["browsers"] if b["name"] == "chromium-headless-shell"]
    if version.split()[-1] != shell["browserVersion"]:
        raise ValueError("Browser version differs from the installed project Playwright pin")
    tiers = {tier: compiler_rows(args.chrome, module, tier, flag, wanted, names)
             for tier, flag in [("Liftoff", "--liftoff-only"), ("TurboFan", "--no-liftoff")]}
    linker_map_hash = hashlib.sha256(args.map.read_bytes()).hexdigest()
    digest = hashlib.sha256()
    with args.chrome.open("rb") as executable:
        for chunk in iter(lambda: executable.read(1024 * 1024), b""):
            digest.update(chunk)
    browser_hash = digest.hexdigest()
    print(json.dumps({"draftSha256": sha, "mapSha256": linker_map_hash,
                      "platform": platform.system(), "architecture": platform.machine(),
                      "browser": version, "browserSha256": browser_hash,
                      "playwrightVersion": playwright, "playwrightRevision": shell["revision"],
                      "routedFunctions": len(routed),
                      "kernelRoots": kernels, "kernelIndices": sorted(helpers),
                      "kernelReachableImports": imported, "kernelUnresolvedCallSitesByIndex": indirect,
                      "functions": [{"function": names[i], "index": i,
                                     **{name: rows[i] for name, rows in tiers.items()}}
                                    for i in sorted(wanted)]}, indent=2))


if __name__ == "__main__":
    main()
