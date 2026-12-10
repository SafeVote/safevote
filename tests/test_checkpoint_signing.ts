// Every private key is ephemeral. Only public requests enter the Lean driver.
import assert from "node:assert/strict";
import { createPublicKey, generateKeyPairSync } from "node:crypto";
import { checkSigningInput } from "./signing-input.ts";
import { printNote, readNote, signedMessage, treeHash } from "./reference/log.ts";
import {
  createCheckpointSigner,
  generateTestKey,
  signCheckpoint,
  signWithCheckpointPorts,
  testPublicKey,
  type CheckpointPorts,
  type CheckpointSigner,
  type TestCheckpoint,
} from "../remote/format2/checkpoint.ts";
import { frame, setupReport } from "../remote/format2/recording.ts";
import { checkpointContext, makeComposite } from "./log/checkpoint.ts";
import { hex, unhex } from "./log/answer.ts";
import { leanReplies } from "./log/lean.ts";

const origin = "log.example/lock";
const nameHex = (name: string) => hex(Buffer.from(name));
const entries = ["first", "next", "last"].map((value) => Buffer.from(value));
const root = treeHash(entries);
const checkpoint = {
  origin: nameHex(origin),
  size: String(entries.length),
  root: hex(root),
  extensions: [],
};
const [printed] = await leanReplies([
  ["checkpoint-print", checkpoint.origin, checkpoint.size, checkpoint.root, []],
]);
assert(printed?.ok && typeof printed.result === "string");
const text = unhex(printed.result);
const intake = { key: generateTestKey(), signedAt: 1800000001 };
const east = { key: generateTestKey(), name: "witness.example/east", signedAt: 1800000002 };
const west = { key: generateTestKey(), name: "witness.example/west", signedAt: 1800000003 };
const request: TestCheckpoint = { mode: "test", origin, text, intake, witnesses: [east, west] };
const trust = [
  checkpoint.origin,
  hex(testPublicKey(intake.key)),
  [east, west].map(({ key, name }) => [nameHex(name), hex(testPublicKey(key))]),
  "2",
];
const note = await signCheckpoint(request);
const parsed = readNote(note);
assert.deepEqual(parsed.text, text);
assert.deepEqual(
  parsed.lines.map((l) => l.name),
  [origin, east.name, west.name],
);
// The independent C2SP test implementation supplies the public keys, key IDs,
// signatures and exact final note. Compare preimages as well as signed bytes.
const roster = [
  { name: origin, time: 0 },
  { name: east.name, time: Number.MAX_SAFE_INTEGER },
].map(({ name, time }) => {
  const { line, pk } = makeComposite(text, time, name);
  return { name, time, line, pk };
});
// External signers receive just their own preimages. Replaying independent
// signatures makes the complete note deterministic for this comparison.
const [logRole, witnessRole] = roster;
assert(logRole && witnessRole);
let invoked = 0;
function roleSigner(
  role: (typeof roster)[number],
  signature = role.line.signature,
): CheckpointSigner {
  return {
    publicKey: unhex(role.pk),
    async sign(message) {
      invoked++;
      assert.deepEqual(message, signedMessage("subtree/v1", role.name, role.time, text));
      assert.equal(message.buffer.byteLength, message.length);
      message.fill(0);
      return signature.slice(8);
    },
  };
}
const ports: CheckpointPorts = {
  mode: "test",
  origin,
  text,
  intake: { signer: roleSigner(logRole), signedAt: logRole.time },
  witnesses: [
    { name: witnessRole.name, signer: roleSigner(witnessRole), signedAt: witnessRole.time },
  ],
};
const supplied = Buffer.from(text);
const waiting = signWithCheckpointPorts({ ...ports, text: supplied });
supplied.fill(0);
assert.deepEqual(await waiting, printNote({ text, lines: roster.map(({ line }) => line) }));
assert.equal(invoked, 2);
await assert.rejects(signWithCheckpointPorts({ ...ports, origin: east.name }));
await assert.rejects(
  signWithCheckpointPorts({ ...ports, witnesses: [{ ...ports.intake, name: east.name }] }),
);
// @ts-expect-error Live mode cannot be selected by bypassing TypeScript.
await assert.rejects(signWithCheckpointPorts({ ...ports, mode: "live" }));
assert.equal(invoked, 2);
await assert.rejects(
  signWithCheckpointPorts({
    ...ports,
    intake: { signedAt: logRole.time, signer: roleSigner(logRole, witnessRole.line.signature) },
    witnesses: [
      {
        name: east.name,
        signedAt: witnessRole.time,
        signer: roleSigner(witnessRole, logRole.line.signature),
      },
    ],
  }),
  /log.signature/,
);

// A valid composite signature under a different application context must fail
// even for the exact public key, name, time and preimage sent by the coordinator.
const otherContext = makeComposite(
  text,
  witnessRole.time,
  east.name,
  undefined,
  "sv2/mldsa65-p384/ballot-header",
);
await assert.rejects(
  signWithCheckpointPorts({
    ...ports,
    witnesses: [
      {
        name: east.name,
        signedAt: witnessRole.time,
        signer: roleSigner({ ...witnessRole, ...otherContext }),
      },
    ],
  }),
  /log.signature/,
);
const isolated = createCheckpointSigner();
// Check the detached signing command independently of the roster coordinator.
// Checkpoint keys sign the composite representative only, with no SLH context.
for (const { name, time } of roster) {
  const message = signedMessage("subtree/v1", name, time, text);
  checkSigningInput("checkpoint", "checkpoint", "-", message, { context: checkpointContext });
}

const detached = Buffer.from(signedMessage("subtree/v1", east.name, witnessRole.time, text));
const nameLengthAt = Buffer.byteLength("subtree/v1\n\0");
const timeAt = nameLengthAt + 1 + Buffer.byteLength(east.name);
const originLengthAt = timeAt + 8;
const startAt = originLengthAt + 1 + Buffer.byteLength(origin);
function changeDetachedByte(at: number, byte: number) {
  const copy = Buffer.from(detached);
  copy.writeUInt8(byte, at);
  return copy;
}
for (const malformed of [
  changeDetachedByte(0, 0),
  changeDetachedByte(nameLengthAt, 0),
  changeDetachedByte(nameLengthAt + 1, 0x20),
  changeDetachedByte(timeAt, 1), // Outside the safe integer range.
  changeDetachedByte(originLengthAt, 255),
  changeDetachedByte(originLengthAt + 1, 0x2b),
  changeDetachedByte(startAt + 7, 1), // A checkpoint must start at zero.
  changeDetachedByte(startAt + 8, 1), // Oversized tree.
  detached.subarray(0, -1),
  Buffer.concat([detached, Buffer.of(0)]),
]) {
  checkSigningInput("checkpoint", "checkpoint", "-", malformed, "refuse signing.input");
  await assert.rejects(isolated.sign(malformed), /Invalid test checkpoint input/);
}
checkSigningInput("row", "checkpoint", "-", detached, "refuse signing.role");
checkSigningInput("checkpoint", "checkpoint", "00".repeat(32), detached, "refuse signing.input");

assert.deepEqual(new Set(Reflect.ownKeys(isolated)), new Set(["publicKey", "sign"]));
const publicKey = isolated.publicKey;
isolated.publicKey.fill(0);
assert.deepEqual(isolated.publicKey, publicKey);
const local = await signWithCheckpointPorts({
  ...ports,
  intake: { signer: isolated, signedAt: 0 },
});
assert.deepEqual(readNote(local).text, text);
await assert.rejects(
  signWithCheckpointPorts({
    ...ports,
    intake: {
      signedAt: 0,
      signer: {
        publicKey,
        async sign() {
          throw Error("offline");
        },
      },
    },
  }),
  /offline/,
);
const header = Buffer.concat([
  frame(text),
  Buffer.from([0, 0, 0, roster.length]),
  ...roster.flatMap(({ name, time, pk }) => {
    const stamp = Buffer.alloc(8);
    stamp.writeBigUInt64BE(BigInt(time));
    return [frame(Buffer.from(name)), frame(unhex(pk)), frame(stamp)];
  }),
]);
const prepare = (data: Buffer) => setupReport(undefined, "prepare-checkpoint", data);
const finish = (data: Buffer) => setupReport(undefined, "finish-checkpoint", data);
assert.deepEqual(await prepare(header), {
  messages: roster.map(({ name, time }) =>
    Buffer.from(signedMessage("subtree/v1", name, time, text)).toString("base64"),
  ),
});
const sigs = roster.map(({ line }) => frame(line.signature.slice(8)));
const complete = Buffer.concat([header, ...sigs]);
assert.deepEqual(await finish(complete), {
  note: Buffer.from(printNote({ text, lines: roster.map(({ line }) => line) })).toString("base64"),
});
await assert.rejects(prepare(complete), /invalid-wire/);
await assert.rejects(finish(header), /invalid-wire/);
await assert.rejects(finish(complete.subarray(0, -1)), /invalid-wire/);
await assert.rejects(finish(Buffer.concat([complete, Buffer.from([0])])), /invalid-wire/);
await assert.rejects(finish(Buffer.concat([header, ...sigs.toReversed()])), /log.signature/);
const corrupted = Buffer.from(complete);
corrupted[corrupted.length - 1] = (corrupted.at(-1) ?? 0) ^ 1;
await assert.rejects(finish(corrupted), /log.signature/);
const verify = (bytes: Uint8Array) => ["checkpoint-sv2", trust, hex(bytes)];
const tamper = (index: number, at: number) => {
  const changed = readNote(note);
  const signature = changed.lines[index]?.signature;
  assert(signature && at < signature.length);
  signature[at] = (signature[at] ?? 0) ^ 1;
  return verify(printNote(changed));
};
const badSignature = { ok: false, error: "log.signature" };
assert.deepEqual(
  await leanReplies([
    verify(note),
    verify(await signCheckpoint({ ...request, witnesses: [east] })),
    tamper(0, 7),
    tamper(1, 8),
    tamper(2, 3412),
    verify(
      printNote({
        ...parsed,
        text: Buffer.from(Buffer.from(text).toString().replace("\n3\n", "\n4\n")),
      }),
    ),
  ]),
  [
    {
      ok: true,
      result: {
        checkpoint,
        log: ["1800000001"],
        cosigners: ["0", "1"],
        times: [["1800000002"], ["1800000003"]],
      },
    },
    { ok: false, error: "log.cosignature" },
    badSignature,
    badSignature,
    badSignature,
    badSignature,
  ],
);

for (const change of [
  { origin: "log.example/other" },
  { text: text.slice(0, -1) },
  { text: Buffer.concat([text, Buffer.from("unsigned extension\n")]) },
  { witnesses: [] },
  { witnesses: [east, east] },
  { witnesses: [{ ...east, name: origin }] },
  { witnesses: [{ ...east, name: "bad name" }] },
  { witnesses: [{ ...east, name: "á".repeat(128) }] },
  { witnesses: [{ ...east, name: "unpaired-\ud800" }] },
  { witnesses: [{ ...east, signedAt: 1.5 }] },
  { witnesses: [{ ...east, signedAt: -1 }] },
  { witnesses: [{ ...east, signedAt: Number.MAX_SAFE_INTEGER + 1 }] },
  { witnesses: [{ ...east, key: { ...east.key, p384: intake.key.p384 } }] },
  { witnesses: [{ ...east, key: { ...east.key, mlDsa: intake.key.mlDsa } }] },
  { intake: { ...intake, key: { ...intake.key, mlDsa: createPublicKey(intake.key.mlDsa) } } },
  {
    intake: {
      ...intake,
      key: {
        ...intake.key,
        p384: generateKeyPairSync("ec", { namedCurve: "prime256v1" }).privateKey,
      },
    },
  },
])
  await assert.rejects(signCheckpoint({ ...request, ...change }));
// A JavaScript caller cannot opt into live signing by bypassing the TS type.
// @ts-expect-error Only synthetic elections are supported.
await assert.rejects(signCheckpoint({ ...request, mode: "live" }));
console.log(
  "Synthetic checkpoints: Lean accepted fresh intake and witness signatures and rejected changed metadata, key components and missing quorum.",
);
