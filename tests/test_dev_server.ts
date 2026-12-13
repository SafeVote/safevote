// Loopback boundary tests, independent of the browser journey. No prints
// of the session URL, credentials, signing inputs or voter submissions.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { startDev } from "../scripts/dev/server.ts";
import { holderDraft } from "../scripts/dev/holder-draft.ts";
import { verifyAdmissionReceipt, verifyDisposition } from "../clients/typescript/safevote.ts";
import { receiptEvidence } from "../ui/receipt/request.ts";
import { verifyHead, type Head } from "../remote/format2/recording.ts";
import { draftFixture } from "./draft-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";

const app = await startDev();
const origin = app.origin;
const token = new URLSearchParams(new URL(app.url).hash.slice(1)).get("session");
assert(token);
const auth = { origin, authorization: "Bearer " + token, "content-type": "application/json" };
const post = (path: string, input: unknown, headers: Record<string, string> = auth) =>
  fetch(origin + "/api/" + path, { method: "POST", headers, body: JSON.stringify(input) });
async function error(reply: Promise<Response>, status: number, code: string) {
  const result = await reply;
  assert.equal(result.status, status);
  assert.equal(result.headers.get("cache-control"), "no-store");
  assert.deepEqual(parse(await result.text()), { error: code });
}
async function success(reply: Promise<Response>) {
  const result = await reply;
  assert.equal(result.status, 200);
  return fieldsOf(parse(await result.text()));
}
function binary(value: unknown) {
  const s = textOf(value);
  const data = Buffer.from(s, "base64");
  assert(data.length && data.toString("base64") === s);
  return data;
}
try {
  const address = app.server.address();
  assert(address && typeof address !== "string" && address.address === "127.0.0.1");
  for (const path of [
    "/api/start",
    "/api/sign",
    "/api/cast",
    "/api/replace",
    "/api/finish",
    "/api/start?x",
    "/remote/protocol.js",
    "/remote/recount.js",
    "/scripts/dev/index.html",
    "/build/wasm/draft.wasm",
    "/scripts/dev/server.ts",
  ]) {
    await error(fetch(origin + path), 404, "not-found");
  }
  for (const path of [
    "/",
    "/scripts/dev/app.js",
    "/scripts/dev/style.css",
    "/ui/web/fonts/source-sans-3.woff2",
    "/ui/web/fonts/stix-two-text.woff2",
  ]) {
    const reply = await fetch(origin + path);
    assert.equal(reply.status, 200);
    assert.equal(reply.headers.get("referrer-policy"), "no-referrer");
    assert.equal(reply.headers.get("cache-control"), "no-store");
    assert.equal(reply.headers.get("cross-origin-resource-policy"), "same-origin");
    const policy = reply.headers.get("content-security-policy") ?? "";
    assert(policy.includes("script-src 'self' 'wasm-unsafe-eval'; worker-src blob:;"));
    assert(policy.includes("connect-src 'self'"));
    assert(!policy.includes("'unsafe-inline'"));
    if (path === "/") assert(!(await reply.text()).includes(token));
    else await reply.body?.cancel();
  }
  const forbidden = await new Promise<number | undefined>((resolve, reject) => {
    const req = request(origin + "/", { headers: { host: "wrong.invalid" } }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
  assert.equal(forbidden, 403);
  await error(
    post("start", {}, { ...auth, origin: "https://outside.invalid" }),
    403,
    "unauthorized",
  );
  await error(
    post("start", {}, { ...auth, authorization: "Bearer " + "!".repeat(token.length) }),
    403,
    "unauthorized",
  );
  await error(post("start", {}, {}), 403, "unauthorized");
  await error(post("start", {}, { ...auth, "content-type": "text/plain" }), 415, "content-type");
  await error(post("start?x", {}), 404, "not-found");
  await error(post("start", ["old"]), 400, "invalid-request");
  await error(post("start", { path: "anything" }), 400, "invalid-request");
  await error(post("start", "x".repeat(1024)), 413, "request-too-large");
  await error(post("finish", {}), 409, "start-first");
  const [first, second] = await Promise.all([post("start", {}), post("start", {})]);
  const [opened, busy] = first.ok ? [first, second] : [second, first];
  await error(Promise.resolve(busy), 409, "busy");
  const info = await success(Promise.resolve(opened));
  assert.deepEqual(Object.keys(info).toSorted(), ["pins", "view", "voter"]);
  const pins = fieldsOf(info["pins"]);
  const definition = textOf(pins["definition"]),
    election = textOf(pins["election"]);
  const view = fieldsOf(info["view"]),
    voter = fieldsOf(info["voter"]);
  assert.equal(binary(voter["handle"]).length, 32);
  assert(binary(voter["credential"]).length > 32);
  const head = await verifyHead({ definition, election }, binary(view["history"]));
  assert.equal(head.size, 7);
  assert.equal(head.size, view["size"]);
  assert.equal(head.root, view["root"]);
  for (const name of ["sign", "cast", "replace", "finish"]) {
    await error(post(name, { head }), 400, "invalid-request");
    await error(post(name, { definition: "00".repeat(32), head }), 409, "stale-election");
  }
  const data = { definition, head };
  await error(post("finish", data), 409, "two-returns-required");
  await error(post("replace", data), 409, "unexpected-revision");
  await error(post("finish", { ...data, head: { ...head, size: 1.5 } }), 400, "invalid-request");
  await error(post("finish", { ...data, head: { ...head, root: "abc" } }), 400, "invalid-request");
  await error(post("finish", { ...data, extra: false }), 400, "invalid-request");
  for (const submission of ["", "not /base64", "YQ", "YR==", null]) {
    await error(post("cast", { ...data, submission }), 400, "invalid-request");
  }
  await error(
    post("cast", { ...data, head: { ...head, size: head.size + 1 }, submission: "YQ==" }),
    409,
    "stale-head",
  );
  await error(post("cast", { ...data, submission: "YQ==" }), 422, "cast-rejected");
  const sign = { definition, revision: 1, message: "YQ==" };
  await error(post("sign", { ...sign, revision: 0 }), 400, "invalid-request");
  await error(post("sign", { ...sign, revision: 2 }), 409, "unexpected-revision");
  await error(post("sign", sign), 400, "invalid-request");
  const other = draftFixture();
  const message = other.review.subarray(36);
  // A correctly framed signing request for a different election cannot
  // borrow this session's test credential even with a valid bearer token.
  await error(
    post("sign", { ...sign, message: message.toString("base64") }),
    400,
    "invalid-request",
  );
  const pin = Buffer.from(definition, "hex"),
    code = Buffer.from(election, "hex");
  assert.equal(pin.length, 32);
  assert.equal(code.length, 32);
  const executable = ".lake/build/bin/safevote";
  const draft = holderDraft(readFileSync("build/wasm/draft.wasm"));
  async function cast(
    revision: 1 | 2,
    current: Record<string, unknown>,
    account: Record<string, unknown>,
    at: Head,
  ) {
    const ballot = await draft.prepare(
      {
        pin,
        code,
        evidence: binary(current["history"]),
        handle: binary(account["handle"]),
        credential: binary(account["credential"]),
      },
      revision === 1 ? "yes" : "no",
      async (statement) => {
        const signed = await success(
          post("sign", {
            definition,
            revision,
            message: Buffer.from(statement).toString("base64"),
          }),
        );
        return binary(signed["signature"]);
      },
    );
    const result = await success(
      post("cast", {
        definition,
        head: at,
        submission: Buffer.from(ballot.submission).toString("base64"),
      }),
    );
    const history = binary(result["history"]);
    const accepted = await verifyHead({ definition, election }, history);
    assert.equal(accepted.size, at.size + 1);
    const tracker = Buffer.from(ballot.tracker).toString("hex");
    const admission = await verifyAdmissionReceipt(
      executable,
      "test",
      pin,
      code,
      receiptEvidence(history, { tracker, revision }),
    );
    assert.deepEqual(parse(new TextDecoder().decode(admission)), {
      ...accepted,
      status: "present",
    });
    return { head: accepted, tracker };
  }
  const original = await cast(1, view, voter, head);
  await error(post("finish", { definition, head: original.head }), 409, "two-returns-required");
  const replaced = await success(post("replace", { definition, head: original.head }));
  const changedView = fieldsOf(replaced["view"]),
    changedVoter = fieldsOf(replaced["voter"]);
  const changed = await verifyHead({ definition, election }, binary(changedView["history"]));
  assert.equal(changed.size, original.head.size + 1);
  assert.equal(changed.size, changedView["size"]);
  assert.equal(changed.root, changedView["root"]);
  assert(binary(changedVoter["handle"]).equals(binary(voter["handle"])));
  assert(!binary(changedVoter["credential"]).equals(binary(voter["credential"])));
  const latest = await cast(2, changedView, changedVoter, changed);
  const finished = await success(post("finish", { definition, head: latest.head }));
  const tally = binary(finished["tally"]);
  const disposition = verifyDisposition(executable, "test", pin, code, tally);
  const report = fieldsOf(parse(new TextDecoder().decode(disposition)));
  assert.equal(report["size"], latest.head.size + 3);
  assert.equal(report["counted"], 1);
  assert.deepEqual(
    report["ballots"],
    [original, latest].map((r, i) => ({
      position: r.head.size - 1,
      revision: i + 1,
      tracker: r.tracker,
      counted: i === 1,
    })),
  );
  const contests = itemsOf(report["contests"]);
  assert.equal(contests.length, 1);
  const contest = fieldsOf(item(contests, 0));
  assert.equal(contest["id"], "city");
  assert.deepEqual(contest["groups"], [
    { cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [0, 1] },
  ]);
  console.log(
    `Loopback demo HTTP: start 200 @${head.size}; sign 200; cast 200 @${original.head.size}; early finish 409 two-returns-required; replace 200 @${changed.size}; sign 200; cast 200 @${latest.head.size}; finish 200 @${String(report["size"])}. Lean: first excluded, replacement counted, city [0,1].`,
  );
  const previous = readdirSync(app.directory);
  assert.equal(previous.length, 1);
  const next = await success(post("start", {}));
  assert.notEqual(fieldsOf(next["pins"])["definition"], definition);
  for (const name of previous) assert(!existsSync(join(app.directory, name)));
  await error(post("finish", data), 409, "stale-election");
} finally {
  await Promise.all([app.close(), app.close()]);
}
assert(!existsSync(app.directory));
console.log(
  "Developer server: loopback, session, request limits, stale election, signing scope, cleanup",
);
