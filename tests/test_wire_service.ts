// Exercise the HTTP operations after principal authentication. Test listeners
// each supply one fixed local assignment; lifecycle owns the grants and signers.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  operationReport,
  verifyHead,
  type Head,
  type Reissued,
} from "../remote/format2/recording.ts";
import { electionService, type ElectionService } from "../remote/format2/service.ts";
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

for (const interrupted of [false, true]) {
  const dir = mkdtempSync(join(tmpdir(), "sv-wire-service-"));
  const close: (() => void | Promise<void>)[] = [];
  try {
    const { pins, history, reissue, replacement, operators } = await setupTestElection();
    const path = join(dir, "poll.db");
    const registrarRef = Buffer.alloc(32, 1).toString("base64url");
    const operatorRef = Buffer.alloc(32, 2).toString("base64url");
    async function serve(
      service: ElectionService,
      completed?: { before: Head & { history: Buffer }; result: Reissued },
    ) {
      const voter = await startVoterServer({ pins, voter: service.voter });
      close.push(() => voter.close());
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
          ...(completed ? { completed } : {}),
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
      return { endpoint: voter.origin + "/api/head", registrar, operator };
    }

    const store = await openRecordingStore(path, pins, history);
    close.push(() => store.close());
    const requested: Buffer[] = [];
    const first = await serve(
      electionService(store, async (statement) => {
        requested.push(Buffer.from(statement));
        if (interrupted) throw Error("witness-offline");
        return operators.witness(statement);
      }),
    );
    const initial = await post(first.endpoint, pins, 200);
    const initialHistory = bytes(initial["history"]);
    const before = await verifyHead(pins, initialHistory);
    assert.equal(before.size, 7);
    assert.deepEqual({ size: initial["size"], root: initial["root"] }, before);
    const changed = (pins.election[0] === "0" ? "1" : "0") + pins.election.slice(1);
    assert.deepEqual(await post(first.endpoint, { ...pins, election: changed }, 409), {
      error: "stale-election",
    });
    const review = await first.registrar.operation();
    assert(review?.target && review.replacement);
    const request = { ...pins, head: before };
    const suffix = "." + review.replacement + '"';
    const differentTarget = (review.target[0] === "0" ? "1" : "0") + review.target.slice(1);
    assert.deepEqual(
      await post(first.registrar.url, request, 409, '"' + differentTarget + suffix),
      {
        error: "stale-review",
      },
    );
    assert.deepEqual(await post(first.endpoint, pins, 200), initial);
    const match = '"' + review.target + suffix;
    assert.equal(requested.length, 0);
    let routes = first;
    let resumedHistory: Buffer | undefined;
    if (interrupted) {
      assert.deepEqual(await post(first.registrar.url, request, 500, match), {
        error: "service-failed",
      });
      assert.equal(requested.length, 1);
      assert.deepEqual(await post(first.endpoint, pins, 200), initial);
      // Release every listener and the recorder. Reopen the same reservation using
      // only the independently held pins, as the local supervisor does on restart.
      for (const stop of close.splice(0).toReversed()) await stop();
      const reopened = await openRecordingStore(path, pins);
      close.push(() => reopened.close());
      const service = electionService(reopened, async (statement) => {
        assert.deepEqual(statement, requested[0]);
        requested.push(Buffer.from(statement));
        return operators.witness(statement);
      });
      const recovered = await service.recovery.resume();
      assert(recovered && "newCredential" in recovered);
      assert.equal(recovered.position, before.size);
      assert.equal(recovered.handle, review.target);
      assert.equal(recovered.newCredential, review.replacement);
      assert.equal(recovered.effect, "void-earlier");
      assert.equal(await service.recovery.resume(), undefined);
      resumedHistory = recovered.history;
      routes = await serve(service, {
        before: { ...before, history: initialHistory },
        result: recovered,
      });
    }
    const { endpoint, registrar, operator } = routes;
    const accepted = await post(registrar.url, request, 200, match);
    if (resumedHistory) assert.deepEqual(accepted, { history: resumedHistory.toString("base64") });
    assert.deepEqual(await post(registrar.url, request, 200, match), accepted);
    assert.equal(requested.length, interrupted ? 2 : 1);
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
      interrupted
        ? "Witness interruption returned HTTP 500 service-failed at head 7. After restart the same checkpoint was signed once; replacement retry and head returned its exact eight-entry history with HTTP 200."
        : "Verified HTTP head 7, changed pin 409 stale-election, changed replacement 409 stale-review, replacement 200 at head 8, stale close 409 stale-head, SVT1 200 with zero ballots and identical final retry",
    );
  } finally {
    try {
      for (const stop of close.toReversed()) await stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}
