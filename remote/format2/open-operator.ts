// Local test-mode finalization of a public SVU1 prefix. Lean checks the signed
// shuffle, openings, ballot reports and sum cross-check before asking for a count.
import { fileURLToPath } from "node:url";
import { verifyOpenTally } from "../../clients/typescript/safevote.ts";
import { openTallyLimit } from "../../clients/typescript/open-tally-response.ts";
import type { SignedRow } from "./close.ts";
import { signOperatorRow, type Operators } from "./operator.ts";
import { frame, prepareOpenCountStep, type Pins } from "./recording.ts";

const executable = fileURLToPath(new URL("../../.lake/build/bin/safevote", import.meta.url));
const signerLimit = 16 * 1024 * 1024;
const noteLimit = 1024 * 1024;

// A signing port may retain even the backing ArrayBuffer of its argument.
function detached(bytes: Uint8Array): Buffer {
  const copy = Buffer.alloc(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

/** Frame a closed SVT1, signed cross-check sums and opaque mix units.
 * Each unit begins with the three SVU1 row counts. Only the Lean producer
 * authenticates the contents and decides which contests and units apply. */
export function openCountPacket(
  closed: Uint8Array,
  sums: readonly SignedRow[],
  units: readonly Uint8Array[],
): Buffer {
  if (sums.length > 256 || units.length > 256) throw Error("limits.exceeded");
  const header = Buffer.alloc(16);
  header.write("SVU1");
  header.writeUInt32BE(sums.length, 4);
  header.writeUInt32BE(units.length, 8);
  // nCounts and the final checkpoint length both start at zero.
  const parts: Uint8Array[] = [header, frame(closed), Buffer.alloc(4)];
  let remaining = openTallyLimit - 24 - closed.byteLength;
  for (const row of sums) {
    const entry = frame(row.entry, Math.min(65535, remaining - 4));
    remaining -= entry.byteLength;
    const body = frame(row.body, Math.min(signerLimit, remaining - 4));
    remaining -= body.byteLength;
    parts.push(entry, body);
  }
  for (const unit of units) {
    if (!(unit instanceof Uint8Array) || unit.byteLength > remaining)
      throw Error("limits.exceeded");
    if (unit.byteLength < 12) throw Error("invalid-wire");
    parts.push(unit);
    remaining -= unit.byteLength;
  }
  return Buffer.concat(parts);
}

export async function finishOpenCount(
  pins: Pins,
  prefix: Uint8Array,
  ops: Pick<Operators, "count" | "witness">,
): Promise<Buffer> {
  const trusted = { ...pins };
  const { count, witness } = ops;
  if (!(prefix instanceof Uint8Array) || prefix.byteLength > openTallyLimit)
    throw Error("limits.exceeded");
  let packet = detached(prefix);
  // The note-length word follows the framed SVT1. Copy all other sections
  // verbatim; the Lean reader owns their bounds, ordering and authentication.
  if (packet.length < 24 || packet.readUInt32BE() !== 0x53565531 || packet.readUInt32BE(12) !== 0)
    throw Error("invalid-wire");
  const noteOffset = 20 + packet.readUInt32BE(16);
  if (noteOffset + 4 > packet.length || packet.readUInt32BE(noteOffset) !== 0)
    throw Error("invalid-wire");

  for (let rows = 0; ; rows++) {
    const next = await prepareOpenCountStep(trusted, packet);
    if ("checkpoint" in next) {
      const note = frame(
        await witness(detached(next.checkpoint)),
        Math.min(noteLimit, openTallyLimit - packet.length),
      );
      const final = Buffer.concat([
        packet.subarray(0, noteOffset),
        note,
        packet.subarray(noteOffset + 4),
      ]);
      const verdict = verifyOpenTally(
        executable,
        "test",
        Buffer.from(trusted.definition, "hex"),
        Buffer.from(trusted.election, "hex"),
        final,
      );
      const text = new TextDecoder().decode(verdict);
      if (text.startsWith("refuse ")) throw Error(text.slice(7));
      return final;
    }
    const remaining = openTallyLimit - packet.length;
    if (rows >= 256 || remaining < 10) throw Error("limits.exceeded");
    const row = await signOperatorRow(
      trusted,
      detached(next.statement),
      count,
      remaining,
      signerLimit,
    );
    packet = Buffer.concat([packet, frame(row.entry, 65535), frame(row.body, signerLimit)]);
    packet.writeUInt32BE(rows + 1, 12);
  }
}
