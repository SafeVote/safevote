// Only public bytes leave this synthetic fixture generator. Both suites use the
// same authority keys, so changing the signing context tests suite separation.
import type { Value } from "./reference/cbor.ts";
import type { fixtureKey } from "./sig/composite.ts";

type Key = ReturnType<typeof fixtureKey>;
export interface Context {
  curve: boolean;
  joint: Buffer;
  share: Buffer;
  ceremony: Buffer;
  guardian: Key;
  guardianRecord: Key;
  pin: Buffer;
  definitionBytes: Buffer;
  rollHead: Buffer;
  hd: Buffer;
  code: Buffer;
  intake: Key;
  issuer: Key;
  reviewer: Key;
  canvass: Key;
  issuerRecord: Key;
  reviewerRecord: Key;
  canvassRecord: Key;
  witnessRecord: Key;
  add(name: string, ...fields: Buffer[]): void;
  row(
    name: string,
    critical: boolean,
    statement: Value[],
    publicFields: Value[],
    body: Value[],
    label?: string,
  ): void;
}
