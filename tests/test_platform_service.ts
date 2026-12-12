// Replay an approved, signed device change through the registrar capability,
// then exercise the public voter HTTP routes on the same SQLite recorder.
import assert from "node:assert/strict";
import { hash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { frame, verifyHead } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { openPlatformClaims } from "../remote/organizer/platform-claim.ts";
import { reservePlatformReplacement } from "../remote/organizer/platform-replacement.ts";
import { item, parse } from "./helpers.ts";
import { decode, encode } from "./reference/cbor.ts";
import { readNote } from "./reference/log.ts";
import { witnessedPlatformFinal } from "./test_witnessed_platform.ts";

// These are the original registrar's reviewed values, independently pinned
// before presenting the retained enrollment assertion.
const pins = {
  definition: "95a6dafd2357ff4e19f7096fd83d7249d108f847054b0efbb958768cbe254446",
  election: "aeea49882971016aa0c40ff349b8f2411a722c1d328dfb5f784d98973b4d5ebd",
};
const initial = {
  size: 7,
  root: "f6e76fe31b81ebeb927a529d310db178d965169b6cf65777814daf5b25bb71e1",
};
const enrolled = {
  size: 8,
  root: "898c5be42cb326502e2b6eb2985aee51e5ad9c8cec09d95a360feb1c12cabe89",
};
const cast = { size: 9, root: "6a7ba2f29a598c3162b11c9ab8a459a5ec3d5c7eed5ae9f88ed1719be986a54e" };

function cursor(bytes: Buffer, start: number) {
  let pos = start;
  const next = () => {
    const length = bytes.readUInt32BE(pos);
    pos += 4;
    assert(length <= bytes.length - pos);
    pos += length;
    return bytes.subarray(pos - length, pos);
  };
  return { next, rest: () => bytes.subarray(pos) };
}

// Reframe the last signed ballot exactly as the recorder's SVB1 input.
// Lean authenticates the entry, the body, the credential and every part.
function materials(sva: Buffer) {
  assert.equal(sva.toString("ascii", 0, 4), "SVA1");
  assert.equal(sva.readUInt32BE(4), 1);
  assert.equal(sva.readUInt32BE(8), 1);
  const ballotCount = sva.readUInt32BE(12);
  assert(ballotCount <= 1);
  const body = cursor(sva, 16);
  const svd = body.next();
  assert.equal(svd.toString("ascii", 0, 4), "SVD1");
  assert.equal(svd.readUInt32BE(4), 0);
  const rules = cursor(svd, 20);
  rules.next(); // definition
  rules.next(); // roll header
  rules.next(); // lock
  const note = rules.next();
  if (!ballotCount) return { note };
  const entries = Array.from({ length: svd.readUInt32BE(8) }, rules.next);
  body.next(); // roll leaf
  body.next(); // original key
  const changes = body.rest();
  assert.equal(changes.readUInt32BE(0), initial.size);
  const afterIndex = cursor(changes, 4);
  afterIndex.next(); // roll amendment
  afterIndex.next(); // replacement key
  return {
    note,
    submission: Buffer.concat([Buffer.from("SVB1"), frame(item(entries, -1)), afterIndex.rest()]),
  };
}

async function post(origin: string, operation: "cast" | "head", body: object, status: number) {
  const response = await fetch(origin + "/api/" + operation, {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await response.text();
  assert.equal(response.status, status, text.slice(0, 150));
  return parse(text);
}

const f = witnessedPlatformFinal();
const good = materials(f.good);
const bad = materials(f.bad);
assert(good.submission && bad.submission);
const checkpoints = [materials(f.updated).note, good.note];
const dir = mkdtempSync(join(tmpdir(), "sv-platform-http-"));
const close: (() => void | Promise<void>)[] = [];
try {
  const claims = openPlatformClaims(join(dir, "claims.sqlite"), true);
  close.push(() => claims.close());
  const store = await openRecordingStore(join(dir, "poll.sqlite"), pins, f.history);
  close.push(() => store.close());
  const requested: Buffer[] = [];
  const service = electionService(store, (text) => {
    const note = item(checkpoints, requested.length);
    assert.deepEqual(text, Buffer.from(readNote(note).text), "unexpected witness request");
    requested.push(Buffer.from(text));
    return Promise.resolve(note);
  });
  const app = await startVoterServer({ pins, voter: service.voter });
  close.push(() => app.close());
  const head = () => post(app.origin, "head", pins, 200);
  assert.deepEqual(await head(), { ...initial, history: f.history.toString("base64") });
  claims.advanceHead(pins.election, null, initial);
  const issuedAt = Date.now();
  const target = {
    ...pins,
    head: initial,
    issuedAt,
    expiresAt: issuedAt + 60_000,
    handle: "00000000000000000000000000000000000000000000000000000000000004d2",
    oldId: "d1483c077fc95cf2ca4f03cabcb7e79b436632f229627d5d8b617e04d475171d",
    newId: "ed879c2ba7531169a4010ab42dbf703e91b204e96601d2577f93fd8a72ccc4fa",
    nonce: "4d57819d64782648976f0f69e38e71cda1e188fadfbeddb04ad06806cc3892a1",
    approved: "c4b4b1ed6a92a46407ea2d85049794adf50cd00a319acec92380b416714a0a6e",
  };
  const approvedStatement = "62f7dc29848aa90c45a1d1ba9d20626e30b0a4cfb4b2c1ea74a3ecc75cd17692";
  const decision = await reservePlatformReplacement(
    claims,
    target,
    f,
    (statement) => hash("sha256", statement) === approvedStatement,
  );
  // Release only the signed amendment whose five public fields the registrar reviewed.
  const limits = { size: 1 << 20, depth: 16 };
  const body = decode(limits, f.amend);
  assert(body.ok && typeof body.value === "object" && !(body.value instanceof Uint8Array));
  assert.equal(body.value.length, 6);
  const statement = encode(limits, [f.code, "roll-amend", 1n, body.value.slice(0, 5)]);
  assert(statement.ok);
  assert.deepEqual(
    Buffer.from(decision),
    Buffer.concat([Buffer.from("sv2/id\0"), statement.bytes]),
  );
  const changed = await service.registrar.replace(initial, f.amend, f.credential);
  assert.deepEqual(changed.history, f.updated);
  assert.equal(changed.handle, target.handle);
  assert.equal(changed.oldCredential, target.oldId);
  assert.equal(changed.newCredential, target.newId);
  assert.equal(changed.effect, "keep-earlier");
  assert.deepEqual(await verifyHead(pins, changed.history), enrolled);
  const before = { ...enrolled, history: f.updated.toString("base64") };
  assert.deepEqual(await head(), before);
  const submit = (packet: Buffer, status: number) =>
    post(
      app.origin,
      "cast",
      { ...pins, head: enrolled, submission: packet.toString("base64") },
      status,
    );
  assert.deepEqual(await submit(bad.submission, 422), { error: "cast-rejected" });
  assert.equal(requested.length, 1, "refused ballot reached the witness");
  assert.deepEqual(await head(), before);
  assert.deepEqual(await submit(good.submission, 200), { history: f.good.toString("base64") });
  assert.equal(requested.length, 2);
  assert.deepEqual(await submit(good.submission, 200), { history: f.good.toString("base64") });
  assert.equal(requested.length, 2, "an exact retry reached the witness");
  assert.deepEqual(await head(), { ...cast, history: f.good.toString("base64") });
  assert.deepEqual(await verifyHead(pins, f.good), cast);
  console.log(
    "Mixed credential service: registrar replay 7→8; wrong assertion returned 422 at unchanged head 8; correct ballot returned 200 and the pinned size-9 history.",
  );
} finally {
  try {
    for (const stop of close.toReversed()) await stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
