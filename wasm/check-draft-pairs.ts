// From the repository root, use the trusted local page sent to the device:
// node wasm/check-draft-pairs.ts build/device/draft-pair.html < copied.json
// Accept the page's original pretty JSON or compact JSON, with LF or CRLF.
// The page is read strictly as data. No supplied JavaScript or Wasm runs.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { readFileSync, readSync, statSync } from "node:fs";
import { draftFixture } from "../tests/draft-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "../tests/helpers.ts";
import { runPairs, type Timing } from "./draft-pairs.ts";

function moduleHash(encoded: unknown) {
  const bytes = Buffer.from(textOf(encoded), "base64");
  assert(bytes.length > 0 && bytes.length <= 16 * 1024 * 1024);
  assert(bytes.toString("base64") === encoded);
  return hash("sha256", bytes);
}

function reference(path: string) {
  const stat = statSync(path);
  assert(stat.isFile() && stat.size <= 48 * 1024 * 1024);
  const page = readFileSync(path, "utf8");
  const start = page.indexOf("<script>");
  const end = page.indexOf("</script>");
  assert(start >= 0 && end > start && page.indexOf("<script>", start + 1) === -1);
  const script = page.slice(start + "<script>".length, end);
  assert(page.slice(0, start).includes(`script-src 'sha256-${hash("sha256", script, "base64")}'`));
  const marker = "\n;PrivateDraft.install(";
  const at = script.lastIndexOf(marker);
  assert(at >= 0 && script.endsWith(");"));
  const input = script.slice(at + marker.length, -2);
  const data = fieldsOf(parse(input));
  assert(JSON.stringify(data).replaceAll("<", "\\u003c") === input);
  const { wasm, wasmSha256, thread, pair, ...fixture } = data;
  assert(typeof thread === "string" && thread.length > 0);
  const { portable, portableSha256, fixtureSha256 } = fieldsOf(pair);
  const expected = draftFixture();
  const keys = [
    "pin",
    "code",
    "handle",
    "credential",
    "choices",
    "seed",
    "evidence",
    "signature",
    "presentation",
    "review",
    "submission",
  ] as const;
  assert.deepEqual(Object.keys(fixture), keys);
  for (const key of keys) assert(fixture[key] === expected[key].toString("base64"));
  const id = {
    haclSha256: moduleHash(wasm),
    portableSha256: moduleHash(portable),
    fixtureSha256: hash("sha256", JSON.stringify(fixture)),
  };
  assert(
    id.haclSha256 === wasmSha256 &&
      id.portableSha256 === portableSha256 &&
      id.fixtureSha256 === fixtureSha256,
  );
  return id;
}

function readReport() {
  const buffer = Buffer.alloc(16 * 1024 + 1);
  let n = 0;
  while (n < buffer.length) {
    const count = readSync(0, buffer, n, buffer.length - n, null);
    if (count === 0) break;
    n += count;
  }
  assert(n < buffer.length);
  const source = buffer.toString("utf8", 0, n).replaceAll("\r\n", "\n").replace(/\n$/, "");
  const report = fieldsOf(parse(source));
  // A parsed object alone loses duplicate keys and rounded numeric literals.
  assert(JSON.stringify(report, null, 2) === source || JSON.stringify(report) === source);
  return report;
}

function timing(value: unknown): Timing {
  const { presentMs, beginMs, finishMs, totalMs } = fieldsOf(value);
  assert(
    typeof presentMs === "number" &&
      typeof beginMs === "number" &&
      typeof finishMs === "number" &&
      typeof totalMs === "number",
  );
  // Each phase and the end-to-end clock are rounded separately. The three
  // rounded phases can exceed their enclosing interval by at most 1 ms.
  assert(totalMs >= Math.max(presentMs, beginMs, finishMs));
  assert(BigInt(presentMs) + BigInt(beginMs) + BigInt(finishMs) <= BigInt(totalMs) + 1n);
  return { presentMs, beginMs, finishMs, totalMs };
}

async function check(path: string) {
  const report = readReport();
  const samples = itemsOf(report["samples"]);
  const count = samples.length;
  assert(count === 2 || count === 4);
  const { product, version } = fieldsOf(report["browser"]);
  // Reapply the page's browser-token allowlist and recompute its order,
  // timing checks and medians, keeping zero ticks from coarse clocks.
  const token =
    product === "unknown"
      ? ""
      : product === "Safari"
        ? `Version/${textOf(version)} Safari/`
        : `${textOf(product)}/${textOf(version)}`;
  const expected = await runPairs(
    count,
    reference(path),
    token,
    new AbortController().signal,
    (backend, index) =>
      Promise.resolve(timing(fieldsOf(item(samples, Math.floor(index / 2)))[backend])),
  );
  assert.deepEqual(report, expected);
  console.log(
    `Consistent with the reference page (${count} pairs). Timings and browser details are self-reported.`,
  );
}

if (process.argv.length !== 3) {
  console.error("Usage: node wasm/check-draft-pairs.ts REFERENCE.html < copied.json");
  process.exitCode = 2;
} else {
  try {
    await check(item(process.argv, 2));
  } catch {
    console.error("Could not validate the draft comparison against the reference page.");
    process.exitCode = 1;
  }
}
