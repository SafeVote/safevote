"""Measure V8 compiler output for the audited private Wasm arithmetic functions."""
import argparse
import base64
import errno
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import runpy
import select
import subprocess
from tempfile import TemporaryDirectory
import time

ROOT = Path(__file__).resolve().parents[1]
routing = runpy.run_path(str(ROOT / "wasm/check-draft-routing.py"))
# Serialize the compiler log. With concurrent compilation, even one background
# task can interleave a header with another function's size record.
FLAGS = "--single-threaded --no-wasm-lazy-compilation --wasm-num-compilation-tasks=1 --print-wasm-code"


def direct_graph(names, offsets, text):
    """Walk direct edges only, keeping each indirect call as an explicit boundary.

    Offsets in the report are file offsets in the pinned Wasm, never host addresses.
    Only the numeric call forms emitted by the project's SDK are supported.
    """
    labels = list(re.finditer(r"(?m)^([0-9a-f]+) <[^>\n]*>:$", text))[1:]
    if not offsets or len(labels) != len(offsets) or len(names) < len(offsets):
        raise ValueError("Incomplete Wasm function list")
    first = len(names) - len(labels)
    for label, offset in zip(labels, offsets):
        if int(label[1], 16) != offset:
            raise ValueError("Wasm disassembly and linker map disagree")

    def walk(roots):
        todo = [names.index(name) for name in roots]
        edges, imports, sites = {}, set(), {}
        while todo:
            i = todo.pop()
            if i in edges or i in imports:
                continue
            if i < first:
                imports.add(i)
                continue
            j = i - first
            end = labels[j + 1].start() if j + 1 < len(labels) else len(text)
            body = text[labels[j].end():end]
            targets = set()
            for line in body.splitlines():
                instruction = line.partition("#")[0].strip()
                if "call" not in instruction and "<unknown>" not in instruction:
                    continue
                call = re.fullmatch(r"([0-9a-f]+):\s+(call|call_indirect)\s+([0-9]+)", instruction)
                if not call:
                    raise ValueError(f"Unsupported call or instruction in {names[i]}")
                offset, target = int(call[1], 16), int(call[3])
                if offset <= offsets[j] or (j + 1 < len(offsets) and offset >= offsets[j + 1]):
                    raise ValueError(f"Call outside body {names[i]}")
                if call[2] == "call_indirect":
                    sites.setdefault(i, []).append([offset, target])
                elif target < len(names):
                    targets.add(target)
                else:
                    raise ValueError(f"Bad direct call in {names[i]}")
            edges[i] = sorted(targets)
            todo.extend(targets)
        return edges, imports, sites

    return walk


def check_sites(module, sites):
    """Check each reported call_indirect, including LLD's padded LEB128 operands."""
    seen = set()
    for calls in sites.values():
        for offset, expected in calls:
            if offset in seen or module[offset:offset+1] != b"\x11":
                raise ValueError("Invalid or repeated indirect call offset")
            seen.add(offset)
            signature, pos = routing["uint"](module, offset + 1)
            table, _ = routing["uint"](module, pos)
            if signature != expected or table != 0:
                raise ValueError("Unexpected indirect call signature or table")


def compiler_output(command, timeout=120):
    # V8 line-buffers terminal output. A pipe lost the renderer's final 49
    # compiler records on macOS even though the browser exited successfully.
    master, slave = os.openpty()
    deadline = time.monotonic() + timeout
    with os.fdopen(master, "rb", buffering=0) as reader, os.fdopen(slave, "wb") as writer:
        with subprocess.Popen(command, stdout=writer) as child:
            writer.close()
            log = bytearray()
            try:
                while True:
                    left = deadline - time.monotonic()
                    if left <= 0 or not select.select([reader], [], [], left)[0]:
                        raise subprocess.TimeoutExpired(command, timeout)
                    try:
                        chunk = reader.read(65536)
                    except OSError as exc:
                        if exc.errno == errno.EIO:  # Linux PTY end of file
                            break
                        raise
                    if not chunk:
                        break
                    log.extend(chunk)
                if child.wait(timeout=max(0, deadline - time.monotonic())):
                    raise subprocess.CalledProcessError(child.returncode, command)
            finally:
                if child.poll() is None:
                    child.kill()
    return log.decode().replace("\r\n", "\n")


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
        output = compiler_output([
            chrome, "--disable-background-networking", "--no-first-run",
            "--user-data-dir=" + str(folder / "profile"), "--js-flags=" + FLAGS + " " + flag,
            "--dump-dom", page.as_uri()])
    completed = f"<output>compiled {len(module)}</output>"
    if completed not in output:
        raise ValueError("Browser did not report successful module compilation")
    # Some shell builds interleave the DOM dump with a renderer's stdout.
    log = re.sub(r"<html>.*?</html>\n?", "", output, flags=re.S)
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
        raise ValueError(f"Missing {tier} compiler records: " + str(sorted(wanted - set(rows))))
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
    walk = direct_graph(names, offsets, disassembly)
    kernel_graphs = {name: walk([name]) for name in kernels}
    helpers = set().union(*(set(graph) for graph, _, _ in kernel_graphs.values()))
    edges, imports, sites = walk(routing["ROUTES"])
    check_sites(module, sites)
    if not helpers.issubset(edges):
        raise ValueError("Kernel omitted from the private call graph")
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
    wanted = set(edges)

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
    flags = {"Liftoff": "--liftoff-only", "TurboFan": "--no-liftoff"}
    tiers = {tier: compiler_rows(args.chrome, module, tier, flag, wanted, names)
             for tier, flag in flags.items()}
    linker_map_hash = hashlib.sha256(args.map.read_bytes()).hexdigest()
    digest = hashlib.sha256()
    with args.chrome.open("rb") as executable:
        for chunk in iter(lambda: executable.read(1024 * 1024), b""):
            digest.update(chunk)
    browser_hash = digest.hexdigest()

    def kernel_report(graph, reached, indirect):
        return {"defined": sorted(graph), "imports": sorted(reached),
                "indirectCallers": sorted(indirect)}

    print(json.dumps({"draftSha256": sha, "mapSha256": linker_map_hash,
                      "platform": platform.system(), "architecture": platform.machine(),
                      "browser": version, "browserSha256": browser_hash,
                      "compilerFlags": {tier: FLAGS + " " + flag for tier, flag in flags.items()},
                      "playwrightVersion": playwright, "playwrightRevision": shell["revision"],
                      "routedFunctions": len(routed),
                      "routeIndices": sorted(routed), "imports": imported,
                      "kernels": {key: kernel_report(*value) for key, value in kernel_graphs.items()},
                      "indirectSitesByCaller": dict(sorted(sites.items())),
                      "functions": [{"function": names[i], "index": i,
                                     "directTargets": edges[i],
                                     **{name: rows[i] for name, rows in tiers.items()}}
                                    for i in sorted(wanted)]}, indent=2))


if __name__ == "__main__":
    main()
