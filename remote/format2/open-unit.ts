// Local integer rehearsal for a single mix unit. Lean builds the shuffle,
// guardian openings and ballot reports, then verifies each returned signature.
import { randomFillSync } from "node:crypto";
import type { AuthoritySigner, TestAuthorities } from "./authorities.ts";
import type { SignedRow } from "./close.ts";
import { openCountPacket } from "./open-operator.ts";
import { prepareOpenUnitStep, type Pins } from "./recording.ts";

const limit = 16 * 1024 * 1024;
const signatureBytes = 3405;

function signer(port: AuthoritySigner) {
  return port.sign.bind(port);
}

export async function rehearseOpenUnit(
  pins: Pins,
  closed: Uint8Array,
  sums: readonly SignedRow[],
  authorities: TestAuthorities,
): Promise<Buffer> {
  const trusted = { definition: pins.definition, election: pins.election };
  const east = signer(authorities.east.row);
  const west = signer(authorities.west.row);
  const collector = signer(authorities.authority.row);
  const requests = [
    ["mix-row", 1, east],
    ["mix-row", 2, west],
    ["open-row", 1, east],
    ["open-row", 2, west],
    ["ballots-row", 0, collector],
  ] as const;
  // Bound the allocation before framing a prefix. The general SVU1 writer also
  // serves larger public records than this one-unit producer can accept.
  if (!(closed instanceof Uint8Array) || sums.length > 256) throw Error("limits.exceeded");
  let size = 24 + closed.byteLength;
  for (const { entry, body } of sums) size += 8 + entry.byteLength + body.byteLength;
  if (size > limit) throw Error("limits.exceeded");
  const prefix = openCountPacket(closed, sums, []);
  if (prefix.length > limit) throw Error("limits.exceeded");
  const input = Buffer.alloc(36 + prefix.length + requests.length * (4 + signatureBytes));
  randomFillSync(input, 0, 32);
  input.writeUInt32BE(prefix.length, 32);
  input.set(prefix, 36);
  let used = 36 + prefix.length;
  try {
    for (const [role, index, sign] of requests) {
      const next = await prepareOpenUnitStep(trusted, input.subarray(0, used));
      if (!("statement" in next) || next.role !== role || next.signer !== index)
        throw Error("unexpected-role");
      // Give a signer its own backing buffer. It may retain or change every byte of it.
      const statement = Buffer.alloc(next.statement.length);
      statement.set(next.statement);
      const signature = await sign(role, statement, trusted.election);
      if (!(signature instanceof Uint8Array) || signature.byteLength !== signatureBytes)
        throw Error("invalid-wire");
      input.writeUInt32BE(signatureBytes, used);
      input.set(signature, used + 4);
      used += 4 + signatureBytes;
    }
    const final = await prepareOpenUnitStep(trusted, input.subarray(0, used));
    if (!("unit" in final)) throw Error("unexpected-role");
    return final.unit;
  } finally {
    input.fill(0, 0, 32);
  }
}
