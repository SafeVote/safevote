// The repair journal supplies the canonical statement and independently provisioned public keys.
import { KeyObject, verify } from "node:crypto";

export interface RepairKeys {
  readonly authority: KeyObject;
  readonly reviewer: KeyObject;
}

export interface Approvals {
  readonly authority: string;
  readonly reviewer: string;
}

type Role = keyof RepairKeys;
const domain = "safevote/poll-repair/v1\0";
const maxBytes = 65_536;
const spki = Buffer.from("302a300506032b6570032100", "hex");

function rawKey(key: KeyObject): Buffer {
  if (!(key instanceof KeyObject) || key.type !== "public" || key.asymmetricKeyType !== "ed25519")
    throw Error("repair.keys");
  const der = key.export({ format: "der", type: "spki" });
  if (der.length !== spki.length + 32 || !der.subarray(0, spki.length).equals(spki))
    throw Error("repair.keys");
  return der.subarray(spki.length);
}

export function checkKeys(keys: RepairKeys): void {
  if (!keys || rawKey(keys.authority).equals(rawKey(keys.reviewer))) throw Error("repair.keys");
}

export function approvalBytes(role: Role, statement: string): Buffer {
  if (role !== "authority" && role !== "reviewer") throw Error("repair.role");
  if (
    typeof statement !== "string" ||
    !statement.length ||
    statement.length > maxBytes ||
    !statement.isWellFormed() ||
    Buffer.byteLength(statement) > maxBytes
  )
    throw Error("repair.statement");
  return Buffer.from(domain + role + "\0" + statement, "utf8");
}

export function verifyApprovals(keys: RepairKeys, statement: string, signatures: Approvals): void {
  const pinned = { authority: keys?.authority, reviewer: keys?.reviewer };
  checkKeys(pinned);
  if (
    !signatures ||
    !Object.hasOwn(signatures, "authority") ||
    !Object.hasOwn(signatures, "reviewer") ||
    Object.keys(signatures).length !== 2
  )
    throw Error("repair.signature");
  for (const role of ["authority", "reviewer"] as const) {
    const encoded = signatures[role];
    if (
      typeof encoded !== "string" ||
      encoded.length !== 128 ||
      !/^[0-9a-f]+$/.test(encoded) ||
      !verify(null, approvalBytes(role, statement), pinned[role], Buffer.from(encoded, "hex"))
    )
      throw Error("repair.signature");
  }
}
