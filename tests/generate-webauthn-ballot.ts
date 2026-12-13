// Output only the public fields for the isolated Lean assertion test.
import assert from "node:assert/strict";
import { draftFixture } from "./draft-fixture.ts";
import { openPlatformAuthenticator, platformRp } from "./platform-authenticator.ts";

const device = await openPlatformAuthenticator();
const get = device.fields;
try {
  if (process.argv[2] === "--witnessed" && process.argv.length === 3) {
    const { witnessedVectors } = await import("./webauthn-witnessed-vectors.ts");
    await witnessedVectors(device.pk, get);
  } else if (process.argv[2] === "--enrollment" && process.argv.length === 3) {
    const { enrollmentVectors } = await import("./webauthn-enrollment-vectors.ts");
    await enrollmentVectors(platformRp, device.pk, get);
  } else {
    assert.equal(process.argv.length, 2);
    const tracker = [...draftFixture().review.subarray(4, 36)];
    const good = await get(tracker);
    const other = await get([...new Uint8Array(32)]);
    await device.foreignOrigin(true);
    const foreign = await get(tracker);
    await device.foreignOrigin(false);
    const second = await device.register();
    const secondSig = await get(tracker, "required", second.id);
    await device.userVerified(false);
    const noUV = await get(tracker, "discouraged");
    assert.equal(noUV[0]?.[32], 1);
    assert.equal(device.pk.length, 65);
    for (const bytes of [
      tracker,
      device.pk,
      ...good,
      ...other,
      ...foreign,
      ...noUV,
      second.pk,
      ...secondSig,
    ])
      console.log(Buffer.from(bytes).toString("base64"));
  }
} finally {
  await device.close();
}
