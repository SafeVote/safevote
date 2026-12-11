// Exercise the actual second-voter terminal with its own ephemeral key. Only
// the independently approved transcript and a matching header may be signed.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { hash, randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { prepareEnrollment, verifyEnrollment } from "../remote/format2/enrollment-proof.ts";
import { createTestSigner } from "../remote/format2/signing.ts";
import { privateAssignment } from "../scripts/dev/assignment.ts";
import { item } from "./helpers.ts";
import { encode, type Value } from "./reference/cbor.ts";
import { ask, request } from "./sig/harness.ts";

function packed(value: Value) {
  const encoded = encode({ depth: 16, size: 1 << 20 }, value);
  assert(encoded.ok);
  return encoded.bytes;
}

const script = fileURLToPath(new URL("../scripts/dev/voter-device.ts", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "sv-holder-"));
const folder = join(root, "out");
const keyPath = join(folder, "enrollment-key.bin");
const proofPath = join(folder, "enrollment-proof.bin");
const pin = () => randomBytes(32).toString("hex");
function refuse(path: string) {
  const test = spawnSync(process.execPath, [script, path], {
    input: "quit\n",
    encoding: "utf8",
    timeout: 15000,
  });
  assert.equal(test.status, 1);
  assert.equal(test.stdout, "");
  assert(!test.stderr.includes(path));
}

async function exercise() {
  const child = spawn(process.execPath, [script, folder], {
    cwd: root,
    timeout: 60000,
    killSignal: "SIGKILL",
  });
  const done = new Promise<number | null>((resolve) => child.once("close", resolve));
  let errors = "";
  child.stderr.setEncoding("utf8").on("data", (part: string) => {
    errors += part;
  });
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  async function read() {
    const line = await lines.next();
    assert(!line.done);
    return line.value;
  }
  async function prompt(expected: string, answer?: string) {
    assert.equal(await read(), expected);
    if (answer !== undefined) child.stdin.write(answer + "\n");
  }
  try {
    await prompt("Public key " + keyPath);
    const pk = readFileSync(keyPath);
    assert.equal(pk.length, 2049);
    await prompt("Public key SHA-256 " + hash("sha256", pk));
    assert.match(await read(), /^Use independently confirmed codes/);

    const scope = { definition: pin(), roll: pin(), code: pin() };
    const challenge = randomBytes(32);
    const others = Array.from({ length: 4 }, () => createTestSigner("row"));
    const keys = others.map((key, i) => (i === 2 ? pk : key.publicKey));
    const messages = await prepareEnrollment(scope, challenge, keys);
    const digest = hash("sha256", item(messages, 2));
    const path = join(root, "private-request");
    const requestBytes = Buffer.concat([challenge, ...keys]);
    writeFileSync(path, requestBytes);
    async function enroll(expected: string, approval: string) {
      await prompt("Enrollment request file", path);
      await prompt("Approved definition", scope.definition);
      await prompt("Approved roll", scope.roll);
      await prompt("Approved election code", scope.code);
      await prompt("Enrollment digest", expected);
      await prompt("Type enroll to approve", approval);
    }
    await enroll(digest, "no");
    await enroll(hash("sha256", requestBytes), "enroll");
    assert.match(await read(), /^Enrollment refused\./);
    assert.deepEqual(readdirSync(folder), ["enrollment-key.bin"]);
    await enroll(digest, "enroll");
    await prompt("Enrollment proof " + proofPath);
    const proof = readFileSync(proofPath);
    assert.equal(proof.length, 3437);
    assert.equal(proof.toString("hex", 0, 32), digest);
    await verifyEnrollment(
      scope,
      challenge,
      keys,
      others.map((key, i) =>
        i === 2 ? proof.subarray(32) : key.sign("enrollment", item(messages, i)),
      ),
    );

    const pins = { definition: scope.definition, election: scope.code };
    const handle = randomBytes(32);
    const credential = Buffer.from(packed(["voter-hybrid", pk, []]));
    const current = { credential, history: Buffer.of(1) };
    const valid = privateAssignment(pins, handle, current);
    async function assign(bytes: Buffer, code = hash("sha256", bytes)) {
      writeFileSync(path, bytes);
      await prompt("Private assignment file", path);
      await prompt("Assignment code", code);
    }
    await assign(valid, pin());
    assert.match(await read(), /^Assignment refused\./);
    for (const field of ["definition", "election"]) {
      await assign(privateAssignment({ ...pins, [field]: pin() }, handle, current));
      assert.match(await read(), /^Assignment refused\./);
    }
    await assign(valid);
    await prompt("Type bind to approve", "no");
    await assign(valid);
    await prompt("Type bind to approve", "bind");

    const parts = [["city", randomBytes(32)]];
    function header(holder: Buffer) {
      const fields = [
        ["public", holder],
        hash("sha256", credential, "buffer"),
        2n,
        2n,
        "west",
        parts,
      ];
      return Buffer.concat([
        Buffer.from("sv2/id\0"),
        packed([Buffer.from(scope.code, "hex"), "ballot-header", 1n, fields]),
      ]);
    }
    async function ballot(message: Buffer, approval: string) {
      writeFileSync(path, message);
      await prompt("Ballot request file", path);
      await prompt("Synthetic ballot request (" + message.length + " bytes)");
      await prompt("SHA-256 " + hash("sha256", message));
      await prompt(
        "Compare this digest with the one shown by the voter. Type sign to approve.",
        approval,
      );
    }
    const message = header(handle);
    await ballot(message, "yes");
    assert.match(await read(), /^No signature saved\./);
    await ballot(header(randomBytes(32)), "sign");
    assert.match(await read(), /^No signature saved\./);
    assert.equal(readdirSync(folder).length, 2);
    await ballot(message, "sign");
    const result = await read();
    assert.match(result, /^Signature .*\/signature-[0-9a-f-]+\.bin$/);
    const file = result.slice("Signature ".length);
    assert.equal(dirname(file), folder);
    const sig = readFileSync(file);
    assert.deepEqual(
      await ask([
        request({
          type: "composite:mldsa65-ecdsa-p384-sha512",
          pk,
          M: message,
          sig,
          ctx: Buffer.from("sv2/mldsa65-p384/ballot-header"),
        }),
      ]),
      ["1"],
    );
    await ballot(message, "quit");
    assert.equal(await done, 0);
    assert((await lines.next()).done);
    assert.equal(errors, "");
    assert.equal(readdirSync(folder).length, 3);
    for (const name of [keyPath, proofPath, file])
      assert.equal(lstatSync(name).mode & 0o777, 0o600);
  } finally {
    if (child.exitCode === null) child.kill("SIGKILL");
    await done;
  }
}

try {
  mkdirSync(folder);
  chmodSync(folder, 0o755);
  refuse(folder);
  chmodSync(folder, 0o700);
  const link = join(root, "linked");
  symlinkSync(folder, link);
  refuse(link);
  assert.deepEqual(readdirSync(folder), []);
  await exercise();
  // The spent holder folder cannot silently be reused by a fresh device.
  const key = readFileSync(keyPath);
  refuse(folder);
  assert.deepEqual(readFileSync(keyPath), key);
} finally {
  rmSync(root, { recursive: true, force: true });
}
console.log(
  "Separate voter terminal checked enrollment, assignment and an approved ballot signature.",
);
