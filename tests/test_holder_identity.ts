// Exercise the exact developer command and refuse untrusted key storage before connecting.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  linkSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readHolderIdentity } from "../scripts/dev/holder-identity.ts";
import { writeHolderIdentity } from "../scripts/dev/holder-identities.ts";

const root = mkdtempSync(join(tmpdir(), "sv-holder-pair-"));
try {
  const output = execFileSync(process.execPath, ["scripts/dev/holder-identities.ts"], {
    env: { ...process.env, TMPDIR: root, TMP: root, TEMP: root },
    encoding: "utf8",
  });
  const authority = /^Authority identity folder (.+)$/m.exec(output)?.[1];
  const voter = /^Voter identity folder (.+)$/m.exec(output)?.[1];
  assert(authority && voter && authority.startsWith(root + "/") && voter.startsWith(root + "/"));
  assert(!output.includes("-----BEGIN"));
  const a = await readHolderIdentity(authority);
  const b = await readHolderIdentity(voter);
  assert.deepEqual(a.peer, b.cert);
  assert.deepEqual(b.peer, a.cert);
  assert.notDeepEqual(a.key, b.key);
  for (const folder of [authority, voter]) {
    assert.equal(statSync(folder).mode & 0o777, 0o700);
    for (const file of ["key.pem", "cert.pem", "peer.pem"])
      assert.equal(statSync(join(folder, file)).mode & 0o777, 0o600);
  }
  assert.throws(() => writeHolderIdentity(authority, b));
  assert.deepEqual(await readHolderIdentity(authority), a);
  const key = join(voter, "key.pem");
  const peer = join(voter, "peer.pem");
  const link = join(root, "linked");
  symlinkSync(voter, link);
  await assert.rejects(readHolderIdentity(link));
  unlinkSync(link);
  chmodSync(voter, 0o755);
  await assert.rejects(readHolderIdentity(voter));
  chmodSync(voter, 0o700);
  chmodSync(key, 0o644);
  await assert.rejects(readHolderIdentity(voter));
  chmodSync(key, 0o600);
  linkSync(key, link);
  await assert.rejects(readHolderIdentity(voter));
  unlinkSync(link);
  writeFileSync(key, a.key);
  await assert.rejects(readHolderIdentity(voter));
  writeFileSync(key, b.key);
  writeFileSync(peer, b.cert);
  await assert.rejects(readHolderIdentity(voter));
  unlinkSync(peer);
  symlinkSync(join(authority, "cert.pem"), peer);
  await assert.rejects(readHolderIdentity(voter));
  assert.deepEqual(readFileSync(key), b.key);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Private test enrollment identities matched both pins and refused indirect, shared and substituted keys.",
);
