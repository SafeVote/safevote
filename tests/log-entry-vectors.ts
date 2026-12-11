// Literal CBOR bytes and field values, independent of the Lean codec. The
// record uses integer 0/1 for criticality and preserves extension public fields.
import type { LogEntryResult } from "../clients/typescript/log-entry.ts";

export function logEntryVectors(): { raw: string; expected: LogEntryResult }[] {
  const id = "00".repeat(31) + "01",
    bodyDigest = "a5".repeat(32);
  const digests = "5820" + id + "5820" + bodyDigest;
  const prefix = "8661780000" + digests;
  const complex = "831bffffffffffffffff8262c3a941ff80";
  const vectors: { raw: string; expected: LogEntryResult }[] = [];
  const accepted = (publicFieldsCbor: string) => {
    vectors.push({
      raw: prefix + publicFieldsCbor,
      expected: {
        ok: true,
        entry: { rowType: "x", version: "0", critical: false, id, bodyDigest, publicFieldsCbor },
      },
    });
  };
  accepted("80");
  accepted("81".repeat(15) + "00"); // depth 16 including the outer record
  accepted("8159ffb2" + "ac".repeat(65458)); // exactly 65,535 bytes
  vectors.push({
    raw: "8663663a781bffffffffffffffff01" + digests + complex,
    expected: {
      ok: true,
      entry: {
        rowType: "f:x",
        version: "18446744073709551615",
        critical: true,
        id,
        bodyDigest,
        publicFieldsCbor: complex,
      },
    },
  });
  for (const [raw, code] of [
    ["", "encoding.truncated"],
    [prefix, "encoding.truncated"],
    [prefix + "80ff", "encoding.trailing"],
    [prefix + "9f", "encoding.indefinite"],
    [prefix + "00", "encoding.shape"],
    [prefix + "81".repeat(16) + "00", "encoding.depth"],
    ["8661200000" + digests + "80", "encoding.token"],
    ["866178180000" + digests + "80", "encoding.not-shortest"],
    ["8661780002" + digests + "80", "encoding.shape"],
    ["8661780000581f" + id.slice(2) + "5820" + bodyDigest + "80", "encoding.shape"],
  ] as const)
    vectors.push({ raw, expected: { ok: false, error: code } });
  return vectors;
}
