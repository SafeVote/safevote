// Synthetic rows in the shape of the example structures of
// SafeVote/Cbor/Examples.lean, which follow the draft schema of format 2
// (docs/spec/schema.cddl): a definition cut down to five fields, the header of a
// ballot and a credential. `safevote cbor row` reads exactly these. Every byte
// and every word comes from the seeded generator.
import type { Value } from "../../engine/cbor.ts";
import type { Rng } from "../fuzz/prng.ts";

const languages = ["en", "es", "fr", "de", "vi", "zh-Hans", "ar", "hi", "ko", "en-US"] as const;
const words = [
  "Kanawha",
  "County",
  "General",
  "Election",
  "Representative",
  "Commissioner",
  "Elección",
  "Générale",
  "Bürgermeister",
  "Đại biểu",
  "选举",
  "代表",
  "انتخابات",
  "चुनाव",
  "선거",
  "Ward 7",
  "District 2",
  "O’Neil-Vázquez",
] as const;
const kinds = ["fips", "ocd-id", "state-level", "local-level", "national-level", "other"] as const;

const digest = (rng: Rng): Uint8Array => rng.bytes(32);
const phrase = (rng: Rng, most: number): string =>
  Array.from({ length: rng.between(1, most) }, () => rng.pick(words)).join(" ");
const id = (rng: Rng, kind: string): string => `${kind}-${rng.below(100000)}`;
/** `i18n = [+ [tag, str]]` */
const i18n = (rng: Rng, most: number): Value =>
  rng
    .shuffled(languages)
    .slice(0, rng.between(1, 3))
    .map((tag) => [tag, phrase(rng, most)]);
/** `extids = [* [etype, value]]` */
const externalIds = (rng: Rng): Value =>
  Array.from({ length: rng.below(3) }, () => [rng.pick(kinds), String(rng.below(100000))]);

/** `["definition", 1, [format, suiteId, mode, election, parties]]` with `count` parties. */
export function definition(rng: Rng, count: number): Value {
  const election: Value = [
    id(rng, "election"),
    i18n(rng, 5),
    "general",
    "2026-11-03",
    BigInt(1793700000 + rng.below(86400)),
    BigInt(1793800000 + rng.below(86400)),
    externalIds(rng),
  ];
  const parties = Array.from({ length: count }, (): Value => [
    id(rng, "party"),
    i18n(rng, 3),
    i18n(rng, 1),
    externalIds(rng),
  ]);
  const body: Value = ["sv2", "sv2-int4096-sha256", rng.pick(["live", "test"]), election, parties];
  return ["definition", 1n, body];
}

/**
 * `["credential", 1, [credentialId, ctype, pub, rpIdHash?]]`. A platform
 * credential has a short key and the hash of its relying party. The others have
 * a key of `hybrid` bytes and no hash.
 */
export function credential(rng: Rng, hybrid: number): Value {
  const platform = rng.chance(1, 5);
  const body: Value = platform
    ? [digest(rng), "webauthn-es256", rng.bytes(65), [digest(rng)]]
    : [digest(rng), rng.pick(["voter-hybrid-prf", "voter-hybrid"]), rng.bytes(hybrid), []];
  return ["credential", 1n, body];
}

/**
 * `["ballot-header", 1, [context, handle, credentialId, revision, styleId,
 * parts, signature]]` with a signature of `signature` bytes.
 */
export function ballotHeader(rng: Rng, context: Uint8Array, signature: number): Value {
  const parts = Array.from({ length: rng.between(1, 12) }, (): Value => [
    id(rng, "contest"),
    digest(rng),
  ]);
  const body: Value = [
    context,
    digest(rng),
    digest(rng),
    BigInt(rng.below(4)),
    id(rng, "style"),
    parts,
    ["voting-key", rng.bytes(signature)],
  ];
  return ["ballot-header", 1n, body];
}
