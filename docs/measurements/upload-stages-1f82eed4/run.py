"""Replay INDEX-04 from the repository root. Instrument disposable sources only."""
import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path.cwd()
REVISION = "1f82eed44202cfb1751a982eaaabcce4ee40641006f63e5d08a4945bb9023fff"
READERS = {"chunks": "5061f113f77e7a6072d328cad0ac7b4c1b9c6d89f6f1907dbccdc626dd399f4e",
           "declared": REVISION}
ROUTES = "remote/format2/routes.ts"


def replace_once(text, old, new):
    if text.count(old) != 1:
        raise ValueError(f"expected one marker for {old}")
    return text.replace(old, new)


def instrument_reader(reader):
    source = subprocess.check_output(["git", "show", f"{READERS[reader]}:{ROUTES}"], text=True)
    # The two requests may overlap. Track the phase of each one across awaits.
    source = replace_once(source, "export async function body(", """
import { writeSync } from "node:fs";
let serial = 0;
const serialByRequest = new WeakMap<IncomingMessage, number>();
function trace(id: number, phase: string) {
  if (!id) return;
  const rss = process.memoryUsage.rss();
  const high = process.resourceUsage().maxRSS * 1024;
  writeSync(2, "UPLOAD " + JSON.stringify({ id, phase, rss, high,
    time: Number(process.hrtime.bigint() / 1000n) }) + "\\n");
}
export async function body(""")
    source = replace_once(source, "const text = new TextDecoder", 'trace(serialByRequest.get(req) ?? 0, "decode");\n    const text = new TextDecoder')
    source = replace_once(source, 'const result = await dispatch(path, snapshot(grant), await body(req, path));', """
      const id = Number(req.headers["content-length"]) === 16777216 ? ++serial : 0;
      if (id) serialByRequest.set(req, id);
      trace(id, "buffer");
      const port = snapshot(grant);
      const fields = await body(req, path);
      if (id && port.role === "voter") {
        const original = port.port;
        port.port = { ...original, cast(expected, submission) {
          trace(id, "verify");
          return original.cast(expected, submission);
        }};
      }
      const result = await dispatch(path, port, fields);""")
    return replace_once(source, "const problem = failure(path, error);",
                        'trace(serialByRequest.get(req) ?? 0, "end");\n      const problem = failure(path, error);')


def instrument_driver(source):
    # Only the uploading code changes. Retain the original signing counts,
    # refusal, disconnect, recovery and durable-store assertions in both arms.
    start = source.index("    const { req, reply } = open(true, body.length);", source.index("async function concurrentUploads("))
    stop = source.index("\n}\n\nasync function pressure(", start)
    source = source[:start] + """
    return body;
  });
  const wireBytes = streams.reduce((sum, body) => sum + body.length, 0);
  const upload = async () => {
    assert.equal(wireBytes, 32 * 1024 * 1024);
    const width = Number(process.env["TRACE_WIDTH"]);
    const tree = [];
    async function sampleTree() {
      const start = Number(process.hrtime.bigint() / 1000n);
      const { poll } = await memory(pollPid, undefined, false);
      tree.push({ start, end: Number(process.hrtime.bigint() / 1000n), ...poll });
    }
    await sampleTree();
    let active = true;
    const sampler = (async () => { while (active) await sampleTree(); })();
    try {
      for (let i = 0; i < streams.length; i += width) {
        const batch = streams.slice(i, i + width).map(body => ({body, ...open(true, body.length)}));
        try {
          const write = async () => {
            await Promise.all(batch.map(async ({ req, body }) => {
              const ready = once(req, "continue");
              req.flushHeaders();
              await ready;
              await new Promise<void>((resolve, reject) =>
                req.write(body.slice(0, -1), error => error ? reject(error) : resolve()));
            }));
            for (const {req, body} of batch) req.end(body.slice(-1));
          };
          const [, ...replies] = await Promise.all([write(), ...batch.map(s => s.reply)]);
          for (const reply of replies) rejected(reply);
        } finally {
          for (const {req} of batch) req.destroy();
        }
      }
    } finally {
      active = false;
      await sampler;
    }
    await sampleTree();
    return {wireBytes, tree};
  };
  return upload();""" + source[stop:]
    source = replace_once(source, "async function concurrentUploads(", "let pollPid = 0;\nasync function concurrentUploads(")
    source = replace_once(source, "const idle = await memory(", "pollPid = fixture.pid;\n    const idle = await memory(")
    source = replace_once(source, "busy503: 3 + overload.recovery.refused", "busy503: 2 + overload.recovery.refused")
    return replace_once(source, "          binarySha256,", """          trace: usage.split("\\n").filter(line => line.startsWith("UPLOAD ")).map(line => JSON.parse(line.slice(7))),
          binarySha256,""")


def run(directory, reader, backend, width):
    (directory / ROUTES).write_text(instrument_reader(reader))
    command = (["node", "tests/measure-poll.ts"] if backend == "sqlite" else
               ["sh", "deploy/test-postgres.sh", "deploy/postgres/measure-poll.ts"])
    raw = subprocess.check_output(command + ["--new", "8", "--uploads"], cwd=directory,
                                  env={**os.environ, "TRACE_WIDTH": str(width)}, text=True)
    report = json.loads(raw)
    probe = report["concurrentUploads"]
    assert report["backend"] == backend and probe["wireBytes"] == 33554432
    assert report["newBallots"]["verifiedReceipts"] == 8
    events = report["trace"]
    for request in [1, 2]:
        assert [e["phase"] for e in events if e["id"] == request] == ["buffer", "decode", "verify", "end"]
    assert len(events) == 8
    assert (events[1]["phase"] == "buffer") == (width == 2)
    return {"reader": reader, "width": width, "backend": backend,
            "binary": report["binarySha256"], "host": report["host"],
            "database": report.get("postgres", {}).get("version", "sqlite"),
            "receipts": 8, "refusals": 2, "wire": probe["wireBytes"],
            "events": events, "samples": probe["tree"]}


def main():
    target = Path(sys.argv[1])
    target.mkdir(exist_ok=False)
    with tempfile.TemporaryDirectory() as work:
        directory = Path(work)
        archive = directory / "source.tar"
        subprocess.run(["git", "archive", "-o", archive, REVISION, "tests", "scripts",
                        "examples", "specs", "publication", "remote", "clients", "engine", "deploy", "ui", "wasm", "package.json",
                        "lean-toolchain", "lakefile.toml", "lake-manifest.json", "SafeVote", "SafeVote.lean"], check=True)
        subprocess.run(["tar", "-xf", archive], cwd=directory, check=True)
        for entry in ["node_modules", "deploy/node_modules", ".lake", "build"]:
            (directory / entry).symlink_to(ROOT / entry, target_is_directory=True)
        driver = directory / "tests/measure-poll.ts"
        driver.write_text(instrument_driver(driver.read_text()))
        expected = hashlib.sha256((ROOT / ".lake/build/bin/safevote").read_bytes()).hexdigest()
        for backend in ["sqlite", "postgres"]:
            for reader in READERS:
                for width in [1, 2]:
                    name = f"{backend}-{reader}-{width}"
                    print(name, flush=True)
                    report = run(directory, reader, backend, width)
                    assert report["binary"] == expected
                    (target / f"{name}.json").write_text(json.dumps(report, indent=2) + "\n")


if __name__ == "__main__":
    main()
