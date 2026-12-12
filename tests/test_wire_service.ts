// Exercise the HTTP operations after principal authentication. Test listeners
// each supply one fixed local assignment; lifecycle owns the grants and signers.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { operationReport, verifyHead } from "../remote/format2/recording.ts";
import { electionService } from "../remote/format2/service.ts";
import { openRecordingStore } from "../remote/format2/store.ts";
import { startVoterServer } from "../remote/format2/voter-server.ts";
import { manageFormat2, readOperation, type ManageFormat2 } from "../remote/organizer/format2.ts";
import { bindLifecycle } from "../remote/organizer/lifecycle.ts";
import { fieldsOf } from "./helpers.ts";
import { setupTestElection } from "./setup-election.ts";

const issuer = "https://office.example.test";

async function assignedRoute(
  resolve: ManageFormat2,
  action: "replace" | "finish",
  reference: string,
) {
  const actor = { issuer, subject: action };
  const path = "/manage/api/" + action;
  const server = createServer((req, res) => {
    if (req.url !== path) {
      res.writeHead(404).end();
      return;
    }
    void manageFormat2(req, res, resolve, actor, action, reference);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert(address && typeof address === "object");
  return {
    url: "http://127.0.0.1:" + address.port + path,
    operation: () => readOperation(resolve, actor, reference),
    close: () => server[Symbol.asyncDispose](),
  };
}

async function post(url: string, input: object, status: number, match?: string) {
  const headers = {
    "Content-Type": "application/json",
    Origin: new URL(url).origin,
    ...(match === undefined ? {} : { "If-Match": match }),
  };
  const response = await fetch(url, { method: "POST", headers, body: JSON.stringify(input) });
  const text = await response.text();
  assert.equal(response.status, status, text.slice(0, 160));
  const body: unknown = JSON.parse(text);
  return fieldsOf(body);
}

function bytes(value: unknown): Buffer {
  assert(typeof value === "string");
  const decoded = Buffer.from(value, "base64");
  assert.equal(decoded.toString("base64"), value);
  return decoded;
}

const dir = mkdtempSync(join(tmpdir(), "sv-wire-service-"));
const close: (() => void | Promise<void>)[] = [];
try {
  const { pins, history, reissue, replacement, operators } = await setupTestElection();
  const store = await openRecordingStore(join(dir, "poll.db"), pins, history);
  close.push(() => store.close());
  const service = electionService(store, async (text) => operators.witness(text));
  const voter = await startVoterServer({ pins, voter: service.voter });
  close.push(() => voter.close());
  const endpoint = voter.origin + "/api/head";
  const initial = await post(endpoint, pins, 200);
  const before = await verifyHead(pins, bytes(initial["history"]));
  assert.equal(before.size, 7);
  assert.deepEqual({ size: initial["size"], root: initial["root"] }, before);
  const changed = (pins.election[0] === "0" ? "1" : "0") + pins.election.slice(1);
  assert.deepEqual(await post(endpoint, { ...pins, election: changed }, 409), {
    error: "stale-election",
  });

  const registrarRef = Buffer.alloc(32, 1).toString("base64url");
  const operatorRef = Buffer.alloc(32, 2).toString("base64url");
  const resolve = await bindLifecycle({
    issuer,
    pins,
    title: "City measure",
    question: "Approve the measure?",
    head: service.voter.head,
    registrar: {
      reference: registrarRef,
      body: reissue,
      credential: replacement.credential,
      replace: service.registrar.replace,
    },
    operator: {
      reference: operatorRef,
      finish: (head) => service.operator.finish(head, operators, "rehearsal"),
    },
  });
  const registrar = await assignedRoute(resolve, "replace", registrarRef);
  close.push(registrar.close);
  const operator = await assignedRoute(resolve, "finish", operatorRef);
  close.push(operator.close);
  const review = await registrar.operation();
  assert(review?.target && review.replacement);
  const request = { ...pins, head: before };
  const suffix = "." + review.replacement + '"';
  const differentTarget = (review.target[0] === "0" ? "1" : "0") + review.target.slice(1);
  assert.deepEqual(await post(registrar.url, request, 409, '"' + differentTarget + suffix), {
    error: "stale-review",
  });
  assert.deepEqual(await post(endpoint, pins, 200), initial);
  const accepted = await post(registrar.url, request, 200, '"' + review.target + suffix);
  const replacementHistory = bytes(accepted["history"]);
  const after = await verifyHead(pins, replacementHistory);
  assert.equal(after.size, before.size + 1);
  assert.deepEqual(await post(endpoint, pins, 200), {
    ...after,
    history: replacementHistory.toString("base64"),
  });
  assert.deepEqual(await post(operator.url, request, 409), { error: "stale-head" });
  const finished = await post(operator.url, { ...pins, head: after }, 200);
  const tally = bytes(finished["tally"]);
  assert.equal(tally.subarray(0, 4).toString(), "SVT1");
  const report = await operationReport(pins, after, tally);
  assert.deepEqual(report, { counted: 0, totals: [0, 0] });
  assert.deepEqual(finished, { tally: tally.toString("base64"), ...report });
  assert.deepEqual(await post(operator.url, { ...pins, head: after }, 200), finished);
  console.log(
    "Verified HTTP head 7, changed pin 409 stale-election, changed replacement 409 stale-review, replacement 200 at head 8, stale close 409 stale-head, SVT1 200 with zero ballots and identical final retry",
  );
} finally {
  try {
    for (const stop of close.toReversed()) await stop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
