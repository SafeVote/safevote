import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { signFile } from "../scripts/dev/file-signer.ts";

const tmp = await mkdtemp(join(tmpdir(), "safevote-sign-"));
try {
  const dir = join(tmp, "responses");
  await mkdir(dir, { mode: 0o700 });
  const file = join(tmp, "private-request.bin");
  const request = Buffer.concat([Buffer.of(0, 0xff), Buffer.from("synthetic data only\n")]);
  const signature = Buffer.alloc(3405, 0xa7);
  let prompts = 0;
  let calls = 0;
  const approve = async (text: string) => {
    prompts++;
    const digest = createHash("sha256").update(request).digest("hex");
    assert(
      text.includes(digest) &&
        text.includes(request.length + " bytes") &&
        text.endsWith("Type sign to approve."),
    );
    assert(!text.includes("synthetic data only") && !text.includes(file));
    return "sign";
  };
  const sign = async (bytes: Uint8Array) => {
    calls++;
    assert(Buffer.from(bytes).equals(request));
    return signature;
  };

  const link = file + ".link";
  const linkedDir = dir + ".link";
  const fifo = file + ".fifo";
  await writeFile(file, request);
  await symlink(file, link);
  await symlink(tmp, linkedDir);
  execFileSync("mkfifo", [fifo]);
  for (const path of [
    link,
    join(linkedDir, "private-request.bin"),
    fifo,
    "/dev/null",
    dir,
    file + ".missing",
  ]) {
    await assert.rejects(signFile(path, dir, sign, approve), { message: "invalid-request-file" });
  }
  for (const n of [0, 1048577]) {
    await writeFile(file, Buffer.alloc(n));
    await assert.rejects(signFile(file, dir, sign, approve), { message: "invalid-request-file" });
  }
  await writeFile(file, request);
  await chmod(dir, 0o755);
  await assert.rejects(signFile(file, dir, sign, approve), { message: "signing-failed" });
  await chmod(dir, 0o700);
  await assert.rejects(signFile(file, join(linkedDir, "responses"), sign, approve), {
    message: "signing-failed",
  });
  assert.equal(prompts, 0);
  for (const answer of ["", "yes", "SIGN", " sign", "sign\n"]) {
    await assert.rejects(
      signFile(file, dir, sign, async () => answer),
      { message: "declined" },
    );
  }
  await assert.rejects(
    signFile(file, dir, sign, async () => {
      throw Error("quit");
    }),
    { message: "quit" },
  );
  assert.equal(calls, 0);
  assert.deepEqual(await readdir(dir), []);

  // A changed source after confirmation starts cannot change what is signed.
  const first = await signFile(file, dir, sign, async (text) => {
    assert.equal(calls, 0);
    await writeFile(file, "different bytes");
    return approve(text);
  });
  assert.equal(calls, 1);
  assert.equal(prompts, 1);
  assert(isAbsolute(first));
  assert.equal(dirname(first), dir);
  assert.match(first, /\.bin$/);
  assert.equal((await lstat(first)).mode & 0o777, 0o600);
  assert.deepEqual(await readFile(first), signature);

  await writeFile(file, request);
  for (const width of [0, 3404, 3406]) {
    await assert.rejects(
      signFile(file, dir, async () => Buffer.alloc(width), approve),
      { message: "signing-failed" },
    );
  }
  await assert.rejects(
    signFile(
      file,
      dir,
      async () => {
        throw Error("private detail");
      },
      approve,
    ),
    { message: "signing-failed" },
  );
  assert.equal((await readdir(dir)).length, 1);
  const pair = await Promise.all([
    signFile(file, dir, sign, approve),
    signFile(file, dir, sign, approve),
  ]);
  assert.equal(new Set([first, ...pair]).size, 3);
  assert.equal(calls, 3);
  assert.deepEqual(await readFile(first), signature);

  const max = Buffer.alloc(1048576, 1);
  await writeFile(file, max);
  const next = await signFile(
    file,
    dir,
    async (bytes) => {
      assert(Buffer.from(bytes).equals(max));
      return signature;
    },
    async () => "sign",
  );
  assert.deepEqual(await readFile(next), signature);
  console.log(
    "Offline synthetic signing required exact confirmation, bounded regular files and private, fresh output.",
  );
} finally {
  await rm(tmp, { recursive: true, force: true });
}
