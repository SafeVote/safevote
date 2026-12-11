// Every branch gets its own signed checkpoint; the wrong-signer branch is
// signed with the other voter's genuine, enrolled key.
import { encode, type Value } from "./reference/cbor.ts";
import { sha256 } from "./reference/log.ts";

function bytes(value: Value) {
  const result = encode({ depth: 16, size: 1 << 20 }, value);
  if (!result.ok) throw Error(result.code);
  return Buffer.from(result.bytes);
}
export function affidavitFields(
  code: Uint8Array,
  handle: Uint8Array,
  otherHandle: Uint8Array,
  tracker: Uint8Array,
  sign: (message: Uint8Array, context: Uint8Array) => { sig: Uint8Array },
  otherSign: (message: Uint8Array, context: Uint8Array) => { sig: Uint8Array },
  credential: Uint8Array,
  history: (entry: Buffer) => Buffer,
): Uint8Array[] {
  const type = "affidavit-commit";
  const context = Buffer.from("sv2/mldsa65-p384/" + type);
  const commitment = sha256(Buffer.from("public fixture commitment"));
  const statement: Value[] = [handle, tracker, commitment, 15n];
  const input = (s: Value[]) =>
    Buffer.concat([Buffer.from("sv2/id\0"), bytes([code, type, 1n, s])]);
  const signature = sign(input(statement), context).sig;
  function packet(s: Value[], sig: Uint8Array, projection = s.slice(0, 2)) {
    const body = bytes([...s, sig]);
    const entry = bytes([type, 1n, 0n, sha256(input(s)), sha256(body), projection]);
    return [history(entry), body, credential];
  }
  const other = statement.with(0, otherHandle);
  const absent = statement.with(1, Buffer.alloc(32, 0x42));
  return [
    tracker,
    commitment,
    ...packet(statement, signature),
    ...packet(statement.with(2, Buffer.alloc(32, 0x43)), signature),
    ...packet(statement, otherSign(input(statement), context).sig),
    ...packet(statement, sign(input(statement), Buffer.from("sv2/mldsa65-p384/ballot-header")).sig),
    ...packet(statement, signature, [handle, commitment]),
    ...packet(other, sign(input(other), context).sig),
    ...packet(absent, sign(input(absent), context).sig),
    ...packet(statement.with(3, 16n), signature),
  ];
}
