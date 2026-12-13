// The supervisor prepares this public archive once, using independently supplied election pins.
import { hash } from "node:crypto";
import {
  openTallyLimit,
  type OpenTallyReport,
} from "../../clients/typescript/open-tally-response.ts";
import { prepareOpenCountRun, readOpenCount } from "../../remote/format2/open-operator.ts";
import type { Operators } from "../../remote/format2/operator.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import {
  isOpenCountReport,
  type OpenCountArchive,
  type OpenCountJob,
} from "../../remote/organizer/open-count-port.ts";

const pin = /^[0-9a-f]{64}$/;

export async function createOpenCountJob(
  pins: Pins,
  prefix: Uint8Array,
  ops: Pick<Operators, "count" | "witness">,
): Promise<OpenCountJob> {
  const trusted = { definition: pins.definition, election: pins.election };
  const run = await prepareOpenCountRun(trusted, prefix, ops);
  const scope = Object.freeze({ ...trusted, prefix: run.digest });
  let archive: OpenCountArchive | undefined;
  let finished: Promise<OpenCountArchive> | undefined;
  return Object.freeze({
    scope,
    get archive() {
      return archive;
    },
    finish() {
      return (finished ??= run.finish().then(({ bytes, report }) => {
        archive = verifiedArchive(trusted, bytes, report);
        return archive;
      }));
    },
  });
}

export async function finalizeOpenCount(
  pins: Pins,
  prefix: Uint8Array,
  ops: Pick<Operators, "count" | "witness">,
): Promise<OpenCountArchive> {
  return (await createOpenCountJob(pins, prefix, ops)).finish();
}

export function prepareOpenCount(pins: Pins, record: Uint8Array): OpenCountArchive {
  if (!(record instanceof Uint8Array) || record.byteLength > openTallyLimit)
    throw RangeError("invalid open-tally input");
  const { definition, election } = pins;
  if (
    typeof definition !== "string" ||
    !pin.test(definition) ||
    typeof election !== "string" ||
    !pin.test(election)
  )
    throw Error("invalid-pin");

  const bytes = Buffer.from(record);
  const trusted = { definition, election };
  return verifiedArchive(trusted, bytes, readOpenCount(trusted, bytes));
}

function verifiedArchive(pins: Pins, bytes: Buffer, tally: OpenTallyReport): OpenCountArchive {
  const report = {
    definition: pins.definition,
    election: pins.election,
    digest: hash("sha256", bytes),
    counted: tally.counted,
    contests: tally.contests,
  };
  if (!isOpenCountReport(report)) throw Error("invalid-open-tally-response");
  return Object.freeze({
    get report() {
      return structuredClone(report);
    },
    file: () => Buffer.from(bytes),
  });
}
