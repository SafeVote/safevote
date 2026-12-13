// The supervisor prepares this public archive once, using independently supplied election pins.
import { hash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import { verifyOpenTally } from "../../clients/typescript/safevote.ts";
import { isFields } from "../../remote/fields.ts";
import { finishOpenCount } from "../../remote/format2/open-operator.ts";
import type { Operators } from "../../remote/format2/operator.ts";
import type { Pins } from "../../remote/format2/recording.ts";
import {
  isOpenCountReport,
  type OpenCountArchive,
} from "../../remote/organizer/open-count-port.ts";

const executable = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
const pin = /^[0-9a-f]{64}$/;

export async function finalizeOpenCount(
  pins: Pins,
  prefix: Uint8Array,
  ops: Pick<Operators, "count" | "witness">,
): Promise<OpenCountArchive> {
  const trusted = { definition: pins.definition, election: pins.election };
  const record = await finishOpenCount(trusted, prefix, ops);
  return prepareOpenCount(trusted, record);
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
  const reply = verifyOpenTally(
    executable,
    "test",
    Buffer.from(definition, "hex"),
    Buffer.from(election, "hex"),
    bytes,
  );
  const text = new TextDecoder().decode(reply);
  if (text.startsWith("refuse ")) throw Error(text.slice("refuse ".length));
  const tally: unknown = JSON.parse(text);
  if (!isFields(tally)) throw Error("invalid-open-tally-response");
  const report = {
    definition,
    election,
    digest: hash("sha256", bytes),
    counted: tally["counted"],
    contests: tally["contests"],
  };
  if (!isOpenCountReport(report)) throw Error("invalid-open-tally-response");
  return Object.freeze({
    get report() {
      return structuredClone(report);
    },
    file: () => Buffer.from(bytes),
  });
}
