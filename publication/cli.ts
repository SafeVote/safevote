#!/usr/bin/env node
// Publish, re-check and list public evidence commitments. Local files only: no
// network, database, signing key or voter data is read by this process.
import { readFileSync } from "node:fs";
import type { Commitment } from "./commitment.ts";
import {
  exactRecord,
  fail,
  fromElectionPin,
  fromFinalManifest,
  fromLiveStatement,
  parseCommitment,
  tuple,
} from "./commitment.ts";
import { FileLog, parseFileLogReceipt } from "./file-log.ts";
import { MultiPublisher } from "./multi.ts";
import { StaticDirectory, parseStaticDirectoryReceipt } from "./static-directory.ts";
import type { Verification } from "./target.ts";
import { reasonOf } from "./target.ts";

const usage = `Usage:
  node publication/cli.ts publish opened PIN TARGET...
  node publication/cli.ts publish checkpoint STATEMENT_JSON TARGET...
  node publication/cli.ts publish final MANIFEST_JSON TARGET...
  node publication/cli.ts verify REPORT_JSON [TARGET...]
  node publication/cli.ts list TARGET

TARGET is log:FILE for a hash-chained log or dir:DIRECTORY for a static directory.
STATEMENT_JSON holds a witnessed live statement or a checkpoint certificate.
MANIFEST_JSON holds the safevote-final-1 output of finalCommitment in deploy/commitment.ts.
REPORT_JSON holds the output of publish. Name targets to check copies elsewhere.`;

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

function json(file: string | undefined): unknown {
  if (!file) fail("missing-input");
  try {
    const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
    return parsed;
  } catch {
    return fail("unreadable-input");
  }
}

function commitmentFrom(stage: string | undefined, source: string | undefined): Commitment {
  if (stage === "opened") return fromElectionPin(source);
  if (stage === "final") return fromFinalManifest(json(source));
  if (stage !== "checkpoint") fail("unknown-stage");
  const value = json(source);
  // A certificate or attestation is [statement, signatures]. A bare statement has four fields.
  return fromLiveStatement(
    Array.isArray(value) && value.length === 2 ? tuple(value, 2, "invalid-statement")[0] : value,
  );
}

interface Check {
  readonly target: string;
  readonly result: Verification;
}

async function verifyReport(report: unknown, overrides: readonly AnyTarget[]): Promise<Check[]> {
  const r = exactRecord(
    report,
    ["commitment", "anchor", "results", "published", "failed"],
    "invalid-report",
  );
  const commitment = parseCommitment(r["commitment"]);
  const results: unknown = r["results"];
  if (!Array.isArray(results)) fail("invalid-report");
  const rows: readonly unknown[] = results;
  const checks = await Promise.all(
    rows.flatMap((row): Promise<Check>[] => {
      // A failed target left no receipt. There is nothing to check for it.
      if (typeof row !== "object" || row === null || !("receipt" in row)) return [];
      const receipt: unknown = row.receipt;
      const kind =
        typeof receipt === "object" && receipt !== null && "kind" in receipt ? receipt.kind : "";
      if (kind === "file-log") {
        const parsed = parseFileLogReceipt(receipt);
        const logs = overrides.filter((t) => t instanceof FileLog);
        return (logs.length ? logs : [new FileLog(parsed.location)]).map(async (t) => ({
          target: t.name,
          result: await t.verify(commitment, parsed),
        }));
      }
      if (kind === "static-directory") {
        const parsed = parseStaticDirectoryReceipt(receipt);
        const directories = overrides.filter((t) => t instanceof StaticDirectory);
        return (directories.length ? directories : [new StaticDirectory(parsed.location)]).map(
          async (t) => ({ target: t.name, result: await t.verify(commitment, parsed) }),
        );
      }
      return fail("unsupported-receipt");
    }),
  );
  if (checks.length === 0) fail("no-receipt-to-verify");
  return checks;
}

const print = (value: unknown): void => console.log(JSON.stringify(value));

async function run([command, a, b, ...rest]: string[]): Promise<boolean> {
  if (command === "publish") {
    const commitment = commitmentFrom(a, b);
    const report = await new MultiPublisher(rest.map(target)).publish(commitment);
    print(report);
    return report.failed === 0;
  }
  if (command === "verify") {
    const targets = [b, ...rest].filter((s) => s !== undefined).map(target);
    const checks = await verifyReport(json(a), targets);
    print(checks);
    return checks.every((c) => c.result.ok);
  }
  if (command === "list" && a && b === undefined) {
    print(await target(a).list());
    return true;
  }
  console.error(usage);
  return false;
}

process.umask(0o022);
try {
  if (!(await run(process.argv.slice(2)))) process.exitCode = 1;
} catch (err) {
  console.error("Publication stopped:", reasonOf(err, "operation-failed"));
  process.exitCode = 1;
}
