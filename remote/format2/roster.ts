// Public rehearsal input. The caller obtains the expected SHA-256 through
// an independent channel. Lean checks ordering and uniqueness when it builds
// the roll with the actual voter credentials and a fresh salt.
import { hash } from "node:crypto";

const header = "safevote-test-roster-v1\n";
export const rosterBytes: number = header.length + 3 * (64 + 1 + 4 + 1);

export interface ApprovedRoster {
  readonly code: string;
  readonly registrations: readonly {
    readonly handle: string;
    readonly style: "east" | "west";
  }[];
}

const approved = new WeakSet<ApprovedRoster>();

export function parseRoster(bytes: Uint8Array, expectedCode: string): ApprovedRoster {
  if (
    !(bytes instanceof Uint8Array) ||
    !(bytes.buffer instanceof ArrayBuffer) ||
    bytes.byteLength !== rosterBytes
  )
    throw Error("invalid-roster");
  const file = Buffer.alloc(rosterBytes);
  file.set(bytes);
  const code = hash("sha256", file);
  if (code !== expectedCode) throw Error("invalid-roster");

  // latin1 preserves high bits so only the exact ASCII spelling can match.
  const text = file.toString("latin1");
  if (!text.startsWith(header) || !text.endsWith("\n")) throw Error("invalid-roster");
  const rows = text.slice(header.length, -1).split("\n");
  if (rows.length !== 3) throw Error("invalid-roster");
  const registrations = rows.map((row) => {
    const handle = row.slice(0, 64);
    const style = row.slice(65);
    if (!/^[0-9a-f]{64}$/.test(handle) || row[64] !== " " || (style !== "east" && style !== "west"))
      throw Error("invalid-roster");
    return Object.freeze({ handle, style });
  });
  const roster = Object.freeze({ code, registrations: Object.freeze(registrations) });
  approved.add(roster);
  return roster;
}

/** Only an authenticated snapshot can supply these rows. Copy the list at
 * slot creation. Each row is already frozen and contains only strings. */
export function rosterRows(roster: ApprovedRoster): ApprovedRoster["registrations"] {
  if (!approved.has(roster)) throw Error("invalid-roster");
  return Object.freeze([...roster.registrations]);
}
