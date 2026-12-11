// Independent version-one signing inputs for the archived public test cases.
import assert from "node:assert/strict";
import { encode, type Value } from "./reference/cbor.ts";
import type { fixtureKey } from "./sig/composite.ts";

type Key = ReturnType<typeof fixtureKey>;
type Kind = "received" | "refusal";

function bytes(v: Value): Buffer {
  const encoded = encode({ depth: 16, size: 1 << 20 }, v);
  assert(encoded.ok);
  return Buffer.from(encoded.bytes);
}

export function signedIntakeReplies(
  election: Uint8Array,
  otherElection: Uint8Array,
  subject: Uint8Array,
  intake: Key,
  other: Key,
): Buffer[] {
  const received = [subject, 100n, 125n];
  const refusal = [subject, "intake.closed", "window", ["voting closed"], 126n];
  const sign = (
    kind: Kind,
    fields: Value[],
    key = intake,
    code = election,
    messageType: Kind = kind,
    label: Kind = kind,
    version = 1n,
  ) => {
    const msg = Buffer.concat([
      Buffer.from("sv2/id\0"),
      bytes([code, messageType, version, fields]),
    ]);
    const context = Buffer.from("sv2/mldsa65-p384/" + label);
    return bytes([...fields, key.sign(msg, context).sig]);
  };
  return [
    sign("received", received),
    sign("refusal", refusal),
    sign("refusal", [subject, "intake.not-open", "window", [], 99n]),
    sign("received", received, other),
    sign("refusal", refusal, other),
    sign("received", received, intake, otherElection),
    sign("refusal", refusal, intake, otherElection),
    sign("received", received, intake, election, "refusal"),
    sign("refusal", refusal, intake, election, "received"),
    sign("received", received, intake, election, "received", "refusal"),
    sign("refusal", refusal, intake, election, "refusal", "received"),
    sign("received", received, intake, election, "received", "received", 2n),
    sign("refusal", [subject, "example.unknown", "window", [], 126n]),
  ];
}
