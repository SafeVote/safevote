// Generate a signed, witnessed test election with the policy identifier in
// the locked definition, then ask an independently registered browser key for
// a proof covering this particular current account and requested replacement.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hash, randomBytes } from "node:crypto";
import { parseDefinitionLines } from "./definition-fixture.ts";
import { item } from "./helpers.ts";
import { openingFixture } from "./opening-fixture.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";

const sha = (value: Uint8Array | string) => hash("sha256", value, "buffer");
const limits = { size: 8192, depth: 4 };
function pack(fields: readonly Value[]) {
  const r = encode(limits, fields);
  assert(r.ok);
  return Buffer.from(r.bytes);
}

function election(...markers: string[]) {
  const fields = parseDefinitionLines(
    execFileSync(process.execPath, ["tests/generate-views.ts", "--ballot-rp-opening", ...markers], {
      encoding: "utf8",
    }),
  );
  return { fields, ...openingFixture(fields) };
}

export async function enrollmentVectors(
  rp: string,
  pk: number[],
  sign: (challenge: number[]) => Promise<number[][]>,
): Promise<void> {
  const policy = pack(["sv2/ballot-rp", 1n, "webauthn-es256", rp, "https://" + rp]);
  const approved = sha(policy),
    marker = "urn:safevote:ballot-rp:v1:sha256:" + approved.toString("hex");
  const good = election(marker);
  const leaf = decode(limits, item(good.fields, 4));
  assert(leaf.ok && Array.isArray(leaf.value));
  const handle: unknown = leaf.value[0];
  assert(handle instanceof Uint8Array);
  const credential = pack(["webauthn-es256", Buffer.from(pk), [sha(rp)]]);
  const proposed = sha(credential),
    nonce = randomBytes(32);
  const transcript = sha(
    Buffer.concat([
      Buffer.from("sv2/webauthn-enrollment\0"),
      pack([
        1n,
        good.pin,
        good.code,
        approved,
        10n,
        Buffer.from(good.fullRoot, "hex"),
        handle,
        sha(item(good.fields, 5)),
        proposed,
        nonce,
      ]),
    ]),
  );
  const assertion = pack((await sign([...transcript])).map((a) => Buffer.from(a)));
  const fields = [
    good.pin,
    good.code,
    good.admissions,
    policy,
    approved,
    handle,
    proposed,
    nonce,
    credential,
    assertion,
    // SVO1 contains a framed SVA1 after its magic and evidence count.
    // This is the very same election, with a separately witnessed earlier head.
    good.partial.subarray(12, 12 + good.partial.readUInt32BE(8)),
  ];
  for (const markers of [
    [],
    [marker, marker],
    [marker, marker.replace(":v1:", ":v2:")],
    [marker.toUpperCase()],
  ]) {
    const v = election(...markers);
    fields.push(v.pin, v.code, v.admissions);
  }
  // Independently authenticated amendments that add a reference after lock,
  // replace it, or retain it while changing the definition version.
  for (const [locked, later] of [
    ["-", marker],
    [marker, marker.replace(":v1:", ":v2:")],
    [marker, marker],
  ] as const) {
    const changed = parseDefinitionLines(
      execFileSync(
        process.execPath,
        ["tests/generate-views.ts", "--ballot-rp-transition", locked, later],
        { encoding: "utf8" },
      ),
    );
    assert.equal(changed.length, 3);
    fields.push(...changed);
  }
  for (const field of fields) console.log(Buffer.from(field).toString("base64"));
}
