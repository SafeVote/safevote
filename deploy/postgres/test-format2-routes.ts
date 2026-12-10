// Only the test host sees every role. Each request obtains a single port.
// Use a real PostgreSQL login and the native Lean verifier throughout.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { Pool } from "pg";
import { electionService } from "../../remote/format2/service.ts";
import { format2Routes, type Grant } from "../../remote/format2/routes.ts";
import { setupTestElection } from "../../remote/format2/setup.ts";
import { amendedFixture } from "../../tests/amended-fixture.ts";
import { draftFixture } from "../../tests/draft-fixture.ts";
import { readNote } from "../../tests/reference/log.ts";
import { fieldsOf, parse, textOf } from "../../tests/helpers.ts";
import { grantFormat2, openPostgresRecordingStore as open } from "./format2.ts";

const socket = process.argv[2] ?? "";
assert.match(socket, /^\/tmp\/safevote-pg-[a-zA-Z0-9]+$/);
const connect = (user: string) =>
  new Pool({ host: socket, user, database: "postgres", port: 5432, ssl: false });
const owner = connect("sv_owner");
try {
  await owner.query(readFileSync(new URL("002_format2.sql", import.meta.url), "utf8"));
  await owner.query("CREATE ROLE sv_routes LOGIN");
  await grantFormat2(owner, "sv_routes");
} finally {
  await owner.end();
}

const writer = connect("sv_routes");
const grants = new Map<string, Grant>();
// Synthetic identities for this loopback test only.
let origin = "";
const handler = format2Routes(async (req) =>
  req.headers.origin === origin ? grants.get(req.headers.authorization ?? "") : undefined,
);
const server = createServer((req, res) => void handler(req, res));
async function post(role: string, path: string, input: unknown, status = 200, requester = origin) {
  const reply = await fetch(origin + "/api/" + path, {
    method: "POST",
    headers: { authorization: role, origin: requester, "content-type": "application/json" },
    body: JSON.stringify(input),
  });
  assert.equal(reply.headers.get("cache-control"), "no-store");
  const data = fieldsOf(parse(await reply.text()));
  assert.equal(reply.status, status, role + " " + path + " " + String(data["error"]));
  if (status !== 200) assert.deepEqual(Object.keys(data), ["error"]);
  return data;
}
try {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const addr = server.address();
  assert(addr && typeof addr !== "string");
  origin = "http://127.0.0.1:" + addr.port;
  const { pin, election, view } = amendedFixture();
  const context = { definition: pin, election };
  const { evidence, submission, changedEvidence } = draftFixture();
  const store = await open(writer, context, evidence);
  const approved = readNote(view.rules.note);
  let witnessed = 0;
  const intake = electionService(store, async (text) => {
    assert(text.equals(approved.text));
    witnessed++;
    return view.rules.note;
  });
  grants.set("participant", { role: "voter", pins: context, port: intake.voter });
  const current = await post("participant", "head", context);
  assert.equal(current["history"], evidence.toString("base64"));
  const ballot = {
    ...context,
    head: { size: current["size"], root: current["root"] },
    submission: submission.toString("base64"),
  };
  await post("participant", "cast", { ...ballot, role: "operator" }, 400);
  await post("participant", "cast", { ...ballot, submission: "!bad" }, 400);
  await post("participant", "cast", { ...ballot, submission: "AQ==" }, 422);
  await post("participant", "cast", { ...ballot, election: "00".repeat(32) }, 409);
  await post("participant", "cast", ballot, 403, "https://other.invalid");
  await post("unknown", "cast", ballot, 403);
  for (const path of ["replace", "finish"]) await post("participant", path, {}, 403);
  for (const path of ["sign", "start", "resume", "head?x"])
    await post("participant", path, {}, 404);
  assert.equal(witnessed, 0);
  const saved = await post("participant", "cast", ballot);
  assert.deepEqual(saved, { history: changedEvidence.toString("base64") });
  assert.deepEqual(await post("participant", "cast", ballot), saved);
  assert.equal(witnessed, 1);
  store.close();

  const { pins, history, operators, reissue, replacement } = await setupTestElection();
  const fresh = await open(writer, pins, history);
  const ports = electionService(fresh, async (text) => operators.witness(text));
  grants.set("registrar", {
    pins,
    role: "registrar",
    port: {
      replace: (expected) => ports.registrar.replace(expected, reissue, replacement.credential),
    },
  });
  grants.set("operator", {
    pins,
    role: "operator",
    port: { finish: (expected) => ports.operator.finish(expected, operators, "rehearsal") },
  });
  const { size, root } = await fresh.head();
  const initial = { ...pins, head: { size, root } };
  await post("operator", "replace", initial, 403);
  await post("registrar", "finish", initial, 403);
  await post("operator", "cast", ballot, 403);
  await post("registrar", "replace", { ...initial, credential: "AQ==" }, 400);
  const change = await post("registrar", "replace", initial);
  const updated = await fresh.head();
  assert.equal(change["history"], updated.history.toString("base64"));
  assert.equal(updated.size, size + 1);
  await post("operator", "finish", initial, 409);
  const end = { ...pins, head: { size: updated.size, root: updated.root } };
  await post("operator", "finish", { ...end, guardians: "rehearsal" }, 400);
  const result = await post("operator", "finish", end);
  assert(Buffer.from(textOf(result["tally"]), "base64").subarray(0, 4).equals(Buffer.from("SVT1")));
  assert.deepEqual(await post("operator", "finish", end), result);
  assert.deepEqual(await post("registrar", "replace", initial), change);
  fresh.close();
  console.log(
    "Format 2 HTTP ports checked signed intake, approved reissue, close, exact retry and role boundaries.",
  );
} finally {
  server.closeAllConnections();
  server.close();
  await writer.end();
}
