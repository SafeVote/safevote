// Launch each role through its CLI. No subcommand gets another operator's secret file.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, statSync, unlinkSync } from "node:fs";
import type { IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { save } from "../remote/shared.ts";
import { get as getTLS } from "node:https";
import { serve } from "../remote/server.ts";
import type { Served } from "../remote/server.ts";
import { openIntake } from "../remote/intake.ts";
// oxlint-disable-next-line import/no-unassigned-import -- registers the native Lean streaming adapter
import "../remote/recount.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
const run = (...args: string[]): unknown => {
  const result = execFileSync(process.execPath, ["remote/cli.ts", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return result ? parse(result) : null;
};
const closed = (served: Served): Promise<unknown> =>
  new Promise((resolve) => served.server.close(resolve));
const tmp = mkdtempSync(join(tmpdir(), "sv-roles-"));
const file = (s: string): string => join(tmp, s);
try {
  // Retired commands must reach usage before attempting to read a bundle.
  for (const command of ["from-frozen", "configure-frozen"]) {
    assert.throws(
      () => run(command, file("out"), file("missing-bundle")),
      /Format 1 reference CLI/,
    );
  }
  const epoch = textOf(fieldsOf(run("epoch"))["epoch"]);
  const ops: string[] = [],
    gs: string[] = [],
    ws: string[] = [];
  for (const [role, n] of [
    ["guardian", 3],
    ["witness", 4],
    ["intake", 1],
  ] as const) {
    for (let i = 1; i <= n; i++) {
      const dir = file(role + i);
      run("operator", dir, epoch, role, String(i));
      ops.push(join(dir, "public.json"));
      if (role === "guardian") gs.push(dir);
      if (role === "witness") ws.push(dir);
    }
  }
  const now = Math.floor(Date.now() / 1000);
  save(file("spec"), {
    epoch,
    title: "Long roll",
    contests: [["Test", ["Yes", "No"]]],
    start: now - 120,
    stop: now - 60,
  });
  // Shape-only abstaining keys exercise a record larger than 1 MiB.
  const roll = Array.from(
    { length: 2048 },
    (_, i) => "8" + "0".repeat(503) + (2 * i + 1).toString(16).padStart(8, "0"),
  );
  save(file("roll"), roll);
  const pub = file("public");
  const configured = run("configure", pub, file("spec"), file("roll"), ...ops.toReversed());
  const pin = textOf(fieldsOf(configured)["pin"]);
  assert.throws(() => run("deliver", item(gs, 0), "00".repeat(32), pub), /wrong-election/);
  for (const dir of gs) run("deliver", dir, pin, pub);
  const deliveries = gs.map((dir) => join(dir, "delivery.json"));
  assert.throws(
    () => run("activate", item(gs, 0), pin, pub, ...deliveries.slice(1)),
    /invalid-delivery-set/,
  );
  for (const dir of gs) run("activate", dir, pin, pub, ...deliveries);
  for (const dir of [...ws, file("intake1")]) run("activate", dir, pin, pub);
  const intake = file("intake1/service");
  const board = file("board"),
    sealed = file("sealed"),
    final = file("result");
  run("freeze", intake, board);
  assert(statSync(board).size > 1048576);
  const signatures = ws.slice(0, 3).map((dir, i) => {
    const out = file("sig" + i);
    run("witness", join(dir, "witness.json"), board, out);
    return out;
  });
  run("seal", pin, board, sealed, ...signatures);
  const factors = gs.slice(1).map((dir, i) => {
    const out = file("factors" + i);
    run("share", join(dir, "guardian.json"), sealed, out);
    return out;
  });
  const result = run("tally", pin, sealed, final, ...factors);
  assert.deepEqual(fieldsOf(result)["totals"], [0, 0, 0]);
  assert.deepEqual(run("verify", pin, final), result);
  assert.deepEqual(run("publish", intake, final), result);
  assert.deepEqual(
    await SafeVoteCount.recount(pin, SafeVoteCount.lines([readFileSync(final, "utf8")])),
    result,
  );
  // Use a pinned ephemeral TLS certificate on loopback. Never disable certificate verification.
  const cert = file("cert.pem"),
    key = file("tls-key.pem");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=127.0.0.1",
      "-addext",
      "subjectAltName=IP:127.0.0.1,DNS:vote.example,DNS:localhost",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  // The certificate names the loopback address. The service answers for its
  // configured origin, which the Host header carries.
  type Reply = { code: number | undefined; body: string; headers: IncomingHttpHeaders };
  const secureGet = (served: Served, host: string, path: string): Promise<Reply> => {
    const address = served.server.address();
    assert(address !== null && typeof address !== "string");
    return new Promise((resolve, reject) => {
      getTLS(
        {
          hostname: "127.0.0.1",
          port: address.port,
          path,
          headers: { host },
          ca: readFileSync(cert),
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (s: string) => (body += s));
          res.on("end", () => resolve({ code: res.statusCode, body, headers: res.headers }));
          res.on("error", reject);
        },
      ).on("error", reject);
    });
  };
  const hosted = await serve(intake, {
    port: 0,
    tls: { bind: "127.0.0.1", origin: "https://vote.example", cert, key },
  });
  try {
    const secure = (path: string): Promise<Reply> => secureGet(hosted, "vote.example", path);
    const published = await secure("/record");
    assert.equal(published.body, readFileSync(final, "utf8"));
    // Every answer over TLS tells the browser to stay on HTTPS, a refusal included.
    const hsts = "max-age=31536000; includeSubDomains";
    assert.equal(published.headers["strict-transport-security"], hsts);
    const refused = await secure("/key.json");
    assert.equal(refused.code, 404);
    assert.equal(refused.headers["strict-transport-security"], hsts);
  } finally {
    await closed(hosted);
  }
  // A TLS rehearsal on localhost or an address pins nothing. A browser that
  // trusts the rehearsal certificate would otherwise force HTTPS on every
  // localhost port for a year, the plain HTTP rehearsals included.
  for (const host of ["localhost", "127.0.0.1"]) {
    const rehearsal = await serve(intake, {
      port: 0,
      tls: { bind: "127.0.0.1", origin: "https://" + host, cert, key },
    });
    try {
      const reply = await secureGet(rehearsal, host, "/record");
      assert.equal(reply.body, readFileSync(final, "utf8"));
      assert.equal("strict-transport-security" in reply.headers, false);
    } finally {
      await closed(rehearsal);
    }
  }
  // Plain loopback HTTP never carries that header: a browser must not be told to insist on TLS there.
  const local = await serve(intake, { port: 0 });
  try {
    const plain = await fetch(local.origin + "/record");
    assert.equal(await plain.text(), readFileSync(final, "utf8"));
    assert.equal(plain.headers.has("strict-transport-security"), false);
    const refused = await fetch(local.origin + "/key.json");
    assert.equal(refused.status, 404);
    assert.equal(refused.headers.has("strict-transport-security"), false);
  } finally {
    await closed(local);
  }
  unlinkSync(join(intake, "box.sqlite"));
  await assert.rejects(openIntake(intake), /missing-database/);
  console.log(
    "Separate CLI operators, pinned delivery, TLS with HSTS, >1 MiB replay and database-loss refusal passed.",
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
