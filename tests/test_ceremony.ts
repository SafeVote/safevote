// Launch each role through its CLI. No subcommand gets another operator's secret file.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, readFileSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { save } from "../remote/shared.ts";
import { get as getTLS } from "node:https";
import { serve } from "../remote/server.ts";
import { openIntake } from "../remote/intake.ts";
import "../remote/recount.ts";
const run = (...args) => {
  const result = execFileSync(process.execPath, ["remote/cli.ts", ...args], {
    encoding: "utf8",
    stdio: "pipe",
  });
  return result ? JSON.parse(result) : null;
};
const tmp = mkdtempSync(join(tmpdir(), "sv-roles-"));
const file = (s) => join(tmp, s);
try {
  const { epoch } = run("epoch");
  const ops = [],
    gs = [],
    ws = [];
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
  const { pin } = run("configure", pub, file("spec"), file("roll"), ...ops.reverse());
  assert.throws(() => run("deliver", gs[0], "00".repeat(32), pub), /wrong-election/);
  for (const dir of gs) run("deliver", dir, pin, pub);
  const deliveries = gs.map((dir) => join(dir, "delivery.json"));
  assert.throws(
    () => run("activate", gs[0], pin, pub, ...deliveries.slice(1)),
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
  assert.deepEqual(result.totals, [0, 0, 0]);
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
      "subjectAltName=IP:127.0.0.1",
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "pipe" },
  );
  const hosted = await serve(intake, {
    port: 0,
    tls: { bind: "127.0.0.1", origin: "https://127.0.0.1", cert, key },
  });
  try {
    const data = await new Promise((resolve, reject) => {
      getTLS(
        {
          hostname: "127.0.0.1",
          port: (hosted.server.address() as import("node:net").AddressInfo).port,
          path: "/record",
          headers: { host: "127.0.0.1" },
          ca: readFileSync(cert),
        },
        (res) => {
          let body = "";
          res.setEncoding("utf8");
          res.on("data", (s) => (body += s));
          res.on("end", () => resolve(body));
          res.on("error", reject);
        },
      ).on("error", reject);
    });
    assert.equal(data, readFileSync(final, "utf8"));
  } finally {
    await new Promise((resolve) => hosted.server.close(resolve));
  }
  unlinkSync(join(intake, "box.sqlite"));
  await assert.rejects(openIntake(intake), /missing-database/);
  console.log(
    "Separate CLI operators, pinned delivery, TLS, >1 MiB replay and database-loss refusal passed.",
  );
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
