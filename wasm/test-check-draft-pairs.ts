// Exercise the CLI against the generated phone page, with synthetic times.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { item, fieldsOf, parse, textOf } from "../tests/helpers.ts";
import { runPairs, type Timing } from "./draft-pairs.ts";

const path = "build/device/draft-pair.html";
const page = readFileSync(path, "utf8");
const body = item(page.split("\n;PrivateDraft.install("), 1).split(");</script>")[0];
assert(body);
const data = fieldsOf(parse(body));
const pair = fieldsOf(data["pair"]);
const id = {
  haclSha256: textOf(data["wasmSha256"]),
  portableSha256: textOf(pair["portableSha256"]),
  fixtureSha256: textOf(pair["fixtureSha256"]),
};
const run = (input: string, reference = path) =>
  spawnSync(process.execPath, ["wasm/check-draft-pairs.ts", reference], {
    input,
    encoding: "utf8",
    timeout: 15000,
  });
function reject(input: string, reference = path) {
  const child = run(input, reference);
  assert.equal(child.status, 1);
  assert.equal(child.stdout, "");
  assert.equal(
    child.stderr,
    "Could not validate the draft comparison against the reference page.\n",
  );
}
function accept(input: string, count: number) {
  const child = run(input);
  assert.equal(child.status, 0);
  assert.equal(child.stderr, "");
  assert.equal(
    child.stdout,
    `Consistent with the reference page (${count} pairs). Timings and browser details are self-reported.\n`,
  );
}

function sample(count: 2 | 4, agent: string, first: Timing) {
  return runPairs(count, id, agent, new AbortController().signal, (_, i) =>
    Promise.resolve(i === 0 ? first : { presentMs: 0, beginMs: i, finishMs: i, totalMs: 3 * i }),
  );
}
// Independent rounding can cost one millisecond. A coarse timer may
// return zero. A long suspension can delay a successful reply.
const first = { presentMs: 1, beginMs: 1, finishMs: 1, totalMs: 2 };
const valid = await sample(2, "Version/18.1 Mobile Safari/605.1", first);
const compact = JSON.stringify(valid);
accept(compact, 2);
accept(JSON.stringify(valid, null, 2).replaceAll("\n", "\r\n") + "\r\n", 2);
accept(JSON.stringify(await sample(4, "unknown", { ...first, totalMs: 9_000_000 })), 4);
accept(
  JSON.stringify(
    await sample(2, "Chrome/134.0.0.0", { presentMs: 0, beginMs: 0, finishMs: 0, totalMs: 0 }),
  ),
  2,
);
for (const patch of [
  { schema: "safevote-draft-pairs-v2" },
  { fixture: "someone-else" },
  { matched: false },
  { fixtureSha256: "d".repeat(64) },
  { portableSha256: id.haclSha256 },
  { haclSha256: id.portableSha256, portableSha256: id.haclSha256 },
  { browser: { product: "Safari", version: "18.1 private-canary" } },
  { browser: { product: "unknown", version: "18" } },
  { samples: valid.samples.slice(1) },
  { samples: valid.samples.toReversed() },
  { medians: { ...valid.medians, hacl: { ...valid.medians.hacl, totalMs: 0 } } },
  { private: "private-canary" },
])
  reject(JSON.stringify({ ...valid, ...patch }));
for (const patch of [
  { beginMs: -1 },
  { finishMs: 1.5 },
  { totalMs: Number.MAX_SAFE_INTEGER + 1 },
  { totalMs: 1 },
  { presentMs: 0, beginMs: 0, finishMs: 2, totalMs: 1 },
  { private: "private-canary" },
]) {
  const copy = structuredClone(valid);
  Object.assign(item(copy.samples, 0).portable, patch);
  reject(JSON.stringify(copy));
}
// Both medians and samples agree here, but intervals cannot overlap.
reject(JSON.stringify(await sample(2, "", { ...first, totalMs: 1 })));
reject(compact.replace('"matched":true', '"matched":false,"matched":true'));
reject(compact + compact);
reject(" ".repeat(16 * 1024) + compact);
reject(compact.slice(0, -1));
reject(compact, path + ".missing");

const folder = mkdtempSync(join(tmpdir(), "draft-page-check-"));
try {
  const alternate = join(folder, "other.html");
  const script = item(item(page.split("<script>"), 1).split("</script>"), 0);
  for (const field of ["wasm", "portable", "seed"]) {
    const encoded = textOf(field === "portable" ? pair[field] : data[field]);
    const changed = script.replace(
      encoded,
      (encoded.startsWith("A") ? "B" : "A") + encoded.slice(1),
    );
    assert(changed !== script);
    // Update the script checksum so only the actual sample and module
    // comparisons can detect stale embedded identity fields.
    writeFileSync(
      alternate,
      page
        .replace(script, () => changed)
        .replace(hash("sha256", script, "base64"), hash("sha256", changed, "base64")),
    );
    reject(compact, alternate);
  }
} finally {
  rmSync(folder, { recursive: true, force: true });
}
console.log("Checked copied draft reports against the local module bytes and signed fixture.");
