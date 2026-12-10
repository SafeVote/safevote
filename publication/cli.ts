#!/usr/bin/env node
// Publish only after checking the signed record against independently retained evidence.
import { readBoundedFile } from "../scripts/read-bounded-file.ts";
import {
  anchorOf,
  commitmentJson,
  digest,
  exactRecord,
  fail,
  parseCommitment,
  verifiedFinal,
  type Commitment,
} from "./commitment.ts";
import { FileLog, parseFileLogReceipt } from "./file-log.ts";
import { MultiPublisher } from "./multi.ts";
import { StaticDirectory, parseStaticDirectoryReceipt } from "./static-directory.ts";
import { reasonOf, type Verification } from "./target.ts";

const usage = `Usage:
  node publication/cli.ts publish DEFINITION ELECTION SUMMARY RECORD TARGET...
  node publication/cli.ts verify DEFINITION ELECTION SUMMARY RECORD REPORT TARGET...
  node publication/cli.ts list TARGET

Use the trusted definition pin, election code, retained summary and signed SVT1 record.
TARGET is log:FILE or dir:DIRECTORY. For verify, supply one target per successful
receipt in report order. You may name a local copy of the same kind.`;

type AnyTarget = FileLog | StaticDirectory;

function target(spec: string): AnyTarget {
  const at = spec.indexOf(":");
  const kind = spec.slice(0, at);
  const path = spec.slice(at + 1);
  if (at < 1 || path === "") fail("invalid-target");
  if (kind === "log") return new FileLog(path, { name: spec });
  if (kind === "dir") return new StaticDirectory(path, { name: spec });
  return fail("invalid-target");
}

function readReport(file: string): unknown {
  const bytes = readBoundedFile(file, 1024 * 1024);
  return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

interface Check {
  readonly target: string;
  readonly result: Verification;
}

async function verifyReport(
  expected: Commitment,
  report: unknown,
  targets: readonly AnyTarget[],
): Promise<boolean> {
  const code = "invalid-report";
  const r = exactRecord(report, ["commitment", "anchor", "results", "published", "failed"], code);
  const anchor = anchorOf(expected);
  if (
    r["anchor"] !== anchor ||
    commitmentJson(parseCommitment(r["commitment"])) !== commitmentJson(expected)
  )
    fail("report-mismatch");
  if (!Array.isArray(r["results"])) fail(code);
  const rows: readonly unknown[] = r["results"];
  const names = new Set<string>();
  const checks: (() => Promise<Check>)[] = [];
  for (const row of rows) {
    if (typeof row !== "object" || !row || !("ok" in row) || typeof row.ok !== "boolean")
      fail(code);
    const fields = exactRecord(row, ["target", "kind", "ok", row.ok ? "receipt" : "reason"], code);
    const name = fields["target"];
    const kind = fields["kind"];
    const prefix = kind === "file-log" ? "log:" : kind === "static-directory" ? "dir:" : fail(code);
    if (typeof name !== "string" || !name.startsWith(prefix) || name === prefix || names.has(name))
      fail(code);
    names.add(name);
    if (!row.ok) {
      if (typeof fields["reason"] !== "string" || !fields["reason"]) fail(code);
      continue;
    }
    // Report locations are untrusted labels. Only command-line paths are opened.
    const destination = targets[checks.length];
    if (!destination || destination.kind !== kind) fail("target-mismatch");
    if (destination instanceof FileLog) {
      const receipt = parseFileLogReceipt(fields["receipt"]);
      if (receipt.anchor !== anchor) fail("report-mismatch");
      checks.push(async () => ({
        target: destination.name,
        result: await destination.verify(expected, receipt),
      }));
    } else {
      const receipt = parseStaticDirectoryReceipt(fields["receipt"]);
      if (receipt.anchor !== anchor) fail("report-mismatch");
      checks.push(async () => ({
        target: destination.name,
        result: await destination.verify(expected, receipt),
      }));
    }
  }
  if (r["published"] !== checks.length || r["failed"] !== rows.length - checks.length) fail(code);
  if (!checks.length || checks.length !== targets.length) fail("target-mismatch");
  const results = await Promise.all(checks.map((check) => check()));
  print(results);
  return r["failed"] === 0 && results.every((check) => check.result.ok);
}

const print = (value: unknown): void => console.log(JSON.stringify(value));

async function run([
  command,
  definition,
  election,
  summary,
  record,
  ...rest
]: string[]): Promise<boolean> {
  if (command === "list" && definition && election === undefined) {
    print(await target(definition).list());
    return true;
  }
  const report = command === "verify" ? rest.shift() : undefined;
  if (
    (command !== "publish" && command !== "verify") ||
    !summary ||
    !record ||
    (command === "verify" && !report) ||
    !rest.length
  ) {
    console.error(usage);
    return false;
  }
  const pins = {
    definition: digest(definition, "invalid-pin"),
    election: digest(election, "invalid-pin"),
  };
  const targets = rest.map(target);
  const paths = targets.map((t) => (t instanceof FileLog ? t.path : t.root));
  if (new Set(paths).size !== paths.length) fail("duplicate-target-name");
  const expected = await verifiedFinal(
    pins,
    readBoundedFile(summary, 512),
    readBoundedFile(record, 16 * 1024 * 1024),
  );
  if (report) return verifyReport(expected, readReport(report), targets);
  const result = await new MultiPublisher(targets).publish(expected);
  print(result);
  return result.failed === 0;
}

process.umask(0o022);
try {
  if (!(await run(process.argv.slice(2)))) process.exitCode = 1;
} catch (err) {
  console.error("Publication stopped:", reasonOf(err, "operation-failed"));
  process.exitCode = 1;
}
