// Exercise the same local filesystem operations as the signer, without
// printing the unlock bytes even when a comparison fails.
import assert from "node:assert/strict";
import {
  chmodSync,
  existsSync,
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  truncateSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { createUnlock, readUnlock } from "../remote/format2/device-unlock.ts";

const root = mkdtempSync(join(tmpdir(), "sv-device-unlock-"));
const voter = join(root, "voter");
const vault = join(root, "voter-unlock");
const path = join(vault, "safevote-unlock.bin");
const refused = { message: "device-unlock" };

async function refuseBoth(folder: string, unlock: string) {
  await assert.rejects(createUnlock(folder, unlock), refused);
  await assert.rejects(readUnlock(folder, unlock), refused);
}

try {
  const inside = join(voter, "nested");
  const alias = join(root, "alias");
  const parent = join(root, "parent");
  for (const dir of [voter, vault, inside]) mkdirSync(dir, { mode: 0o700 });
  symlinkSync(voter, alias);
  symlinkSync(root, parent);
  for (const [a, b] of [
    [voter, voter],
    [voter, realpathSync(voter)],
    [voter, inside],
    [inside, voter],
    [voter, realpathSync(inside)],
    [voter, alias],
    [voter, join(alias, "nested")],
    [alias, vault],
    [voter, join(parent, "voter-unlock")],
    [join(root, "absent"), vault],
    [voter, join(root, "absent")],
  ] as const)
    await refuseBoth(a, b);
  for (const dir of [voter, vault]) {
    chmodSync(dir, 0o750);
    await refuseBoth(voter, vault);
    chmodSync(dir, 0o700);
  }
  assert(!existsSync(path));
  await assert.rejects(readUnlock(voter, vault), refused);
  assert(!existsSync(path));

  // The signer repeats the empty-folder check even if the terminal just
  // accepted this location. Nothing should be created beside an old grant.
  const stale = join(vault, "unlock-grant.sqlite");
  writeFileSync(stale, "occupied", { mode: 0o600 });
  await assert.rejects(createUnlock(voter, vault), refused);
  assert(!existsSync(path));
  assert(readFileSync(stale).equals(Buffer.from("occupied")));
  unlinkSync(stale);

  const attempts = await Promise.allSettled([
    createUnlock(voter, vault),
    createUnlock(voter, vault),
  ]);
  const success = attempts.filter((r) => r.status === "fulfilled");
  assert.equal(success.length, 1);
  const key = success[0]?.value;
  assert(key && key.length === 32);
  const info = lstatSync(path);
  assert(info.isFile() && info.size === 32 && info.nlink === 1);
  assert.equal(info.mode & 0o777, 0o600);
  assert(key.equals(readFileSync(path)));
  await assert.rejects(createUnlock(voter, vault), refused);
  await refuseBoth(alias, vault);
  await refuseBoth(voter, join(parent, "voter-unlock"));
  await refuseBoth(vault, vault);
  await refuseBoth(realpathSync(root), vault);
  for (const dir of [voter, vault]) {
    chmodSync(dir, 0o750);
    await assert.rejects(readUnlock(voter, vault), refused);
    chmodSync(dir, 0o700);
  }
  const next = await readUnlock(relative(process.cwd(), voter), realpathSync(vault));
  assert(next.equals(key));
  next.fill(0);
  assert(key.equals(await readUnlock(voter, vault)));

  const second = join(root, "second");
  mkdirSync(second, { mode: 0o700 });
  assert(!key.equals(await createUnlock(voter, second)));
  for (const mode of [0o644, 0o660, 0o700]) {
    chmodSync(path, mode);
    await assert.rejects(readUnlock(voter, vault), refused);
  }
  chmodSync(path, 0o400);
  assert(key.equals(await readUnlock(voter, vault)));
  chmodSync(path, 0o600);
  const link = join(voter, "copy");
  linkSync(path, link);
  await refuseBoth(voter, vault);
  unlinkSync(link);
  for (const size of [0, 31, 33, 1048576]) {
    truncateSync(path, size);
    await refuseBoth(voter, vault);
    assert.equal(lstatSync(path).size, size);
  }
  unlinkSync(path);
  writeFileSync(link, key, { mode: 0o600, flag: "wx" });
  symlinkSync(link, path);
  await refuseBoth(voter, vault);
  assert(key.equals(readFileSync(link)));
  key.fill(0);
  unlinkSync(path);
  mkdirSync(path, { mode: 0o700 });
  await refuseBoth(voter, vault);
  console.log("Device unlock separation, exclusive creation, restart and unsafe files checked");
} finally {
  rmSync(root, { recursive: true, force: true });
}
