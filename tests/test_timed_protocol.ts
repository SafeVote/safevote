// Replay public synthetic submissions. --capture signs fresh decisions using
// this same local intake and writes a new directory only after verification.
// --fixed-vectors reproduces the byte pins below; an optional new directory retains them.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { hash } from "node:crypto";
import { once } from "node:events";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frame } from "../remote/format2/recording.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";
import { checkSeededRetry } from "./test_seeded_log.ts";
import { checkProgression, checkpointOf, subjectOf } from "./timed-prefixes.ts";

const archive = "tests/fixtures/wire-intake-protocol";
const inputs = {
  "prelock.note": "prelockNote",
  "lock.svd": "definition",
  "locked.sva": "locked",
  "admitted.sva": "admitted",
  "closed.svc": "closed",
  "early.svb": "early",
  "accepted.svb": "accepted",
  "late.svb": "late",
};
// Independently repeated --timed-intake runs using the chapter 14 public seed.
const fixedPins = {
  definition: "10ad6d837a4dc4c3f31b8cf57b327017cda088b8c1a8874efee634d198c47d0f",
  election: "7a20c12aa98d17583cbd24d845ae31df5f4c0e42898ba7bf33fcd4648bc34feb",
};
const fixedFiles = {
  "prelock.note": "23ddd42b40104fb866a83ef2c452b494f1ab90ef0d0dfdca9da85401c1b06d51",
  "lock.svd": "50a991ad75aed487630bc0c33e3c6098974b5e165ba246ea27de725d137d35b2",
  "locked.sva": "5d278d846b660db71dcdd04db597583717ff2cde35292ef5ae6a9762006af77c",
  "admitted.sva": "8c515981dcf5a8f8958d8eb433521655fe2ab2087b2b13ac75812785c2e5ff42",
  "closed.svc": "e963ee31c49b5fc1beacdd65632754205ee8106526026c21c1f43bcdea04278e",
  "early.svb": "c4726351f6f82275ed350fee1ff38f533e8ecceaa47caf986bf10baa553fcd55",
  "accepted.svb": "ad97b49d2cc4fbb048faeb17a5c06d56ba8072175ee80340529ffa4b1f9e94a3",
  "late.svb": "142255394f5b4f5bcd21a0a5bf043042e1ba92c77f2c810c1c115a10343a376c",
  "early.reply": "e0c43981c1da9da19f2e1c8c893a090a08bc8073c7ec7dcc08dda57bdf579f52",
  "late.reply": "daa867eeb2ab3b0d00d67c3d4ce2bf88a5e9c4794366c97c6c7301e2af7f7cc3",
};
type Pins = { definition: string; election: string };
type Sign = (subject: string, code: string, time: number) => Promise<Buffer>;

function verify(args: string[], input: Buffer, fail?: string) {
  const r = runPublicVerifier(".lake/build/bin/safevote", args, input);
  assert.ifError(r.error);
  assert.equal(r.stderr.length, 0, r.stderr.toString());
  const out = r.stdout.toString("utf8");
  if (fail) {
    assert.equal(r.status, 1, out);
    assert.equal(out, "refuse " + fail + "\n");
    return {};
  }
  assert.equal(r.status, 0, args[0] + " " + out);
  return fieldsOf(parse(out));
}

async function observe(pins: Pins, files: Record<string, Buffer>, sign?: Sign) {
  const file = (name: string) => {
    const value = files[name];
    assert(value, name);
    return value;
  };
  checkProgression(files);
  const args = ["test", pins.definition, pins.election];
  const locked = file("locked.sva"),
    admitted = file("admitted.sva");
  const lockNote = checkpointOf(file("lock.svd"));
  const step = (base: Buffer, packet: Buffer, arrival: number, snapshot: string) => {
    const at = Buffer.alloc(8);
    at.writeBigUInt64BE(BigInt(arrival));
    const evidence = snapshot === "locked.sva" ? lockNote : file(snapshot);
    return {
      args: ["check-intake-step", ...args, snapshot === "closed.svc" ? "canvass" : "checkpoint"],
      input: Buffer.concat([at, frame(base), frame(packet), frame(evidence)]),
    };
  };
  const replyCheck = (subject: string, raw: Buffer, fail?: string) =>
    verify(
      ["verify-intake-reply", ...args, "refusal", subject],
      Buffer.concat([frame(file("lock.svd")), frame(raw)]),
      fail,
    );

  const trials = [];
  // The signer sees the subject and protocol outcome only after Lean has
  // authenticated the candidate and evaluated the observed prefix and clock.
  let current = "prelock.note";
  async function submit(
    id: string,
    arrival: number,
    submission: string,
    base: Buffer,
    reply: string | null,
    expected: string | null,
    size: number,
  ) {
    const before = current;
    const packet = file(submission);
    const request = step(base, packet, arrival, before);
    const observed = verify(request.args, request.input);
    const subject = subjectOf(packet);
    const refusal = observed["refusal"];
    assert.deepEqual(observed, {
      subject,
      arrival,
      size,
      lockIndex: 6,
      closeIndex: before === "closed.svc" ? 8 : null,
      refusal: expected,
    });
    if (refusal === null) {
      assert.equal(reply, null);
      const result = verify(["verify-admissions", ...args], admitted);
      assert.equal(result["size"], size + 1);
      current = "admitted.sva";
    } else {
      assert(reply && typeof refusal === "string");
      if (sign) files[reply] = await sign(subject, refusal, arrival);
      assert.deepEqual(replyCheck(subject, file(reply)), {
        type: "refusal",
        subject,
        time: String(arrival),
        code: refusal,
        where: "window",
        detail: null,
      });
    }
    return { id, arrival, submission, before, after: current, reply, subject, refusal };
  }
  trials.push(
    await submit("before-lock", 98, "early.svb", locked, "early.reply", "intake.not-open", 6),
  );
  current = "locked.sva";
  trials.push(await submit("admitted", 150, "accepted.svb", locked, null, null, 7));
  assert.equal(current, "admitted.sva");
  current = "closed.svc";
  trials.push(
    await submit("after-close", 202, "late.svb", admitted, "late.reply", "intake.closed", 10),
  );

  // Move only the clock to midday. The log boundaries must still decide.
  for (const [base, ballot, observation, expected] of [
    [locked, "early.svb", "prelock.note", "intake.not-open"],
    [admitted, "late.svb", "closed.svc", "intake.closed"],
  ] as const) {
    const r = step(base, file(ballot), 150, observation);
    assert.equal(verify(r.args, r.input)["refusal"], expected);
  }
  // Conversely a locked election still has to pass its signed window.
  for (const [t, expected] of [
    [99, "intake.not-open"],
    [100, null],
    [199, null],
    [200, "intake.closed"],
  ] as const) {
    const r = step(locked, file("accepted.svb"), t, "locked.sva");
    assert.equal(verify(r.args, r.input)["refusal"], expected);
  }
  const wrongPrefix = step(locked, file("late.svb"), 202, "closed.svc");
  verify(wrongPrefix.args, wrongPrefix.input, "log.root");
  const prior = step(locked, file("early.svb"), 98, "prelock.note");
  const stale = step(admitted, file("early.svb"), 98, "prelock.note");
  verify(stale.args, stale.input, "lock.order");
  const tooLate = Buffer.from(prior.input);
  tooLate.writeBigUInt64BE(1n << 53n);
  verify(prior.args, tooLate, "limits.exceeded");
  for (const [offset, limit] of [
    [8, 16 << 20],
    [12 + locked.length, 16 << 20],
    [16 + locked.length + file("early.svb").length, 1 << 20],
  ] as const) {
    const oversized = Buffer.from(prior.input);
    oversized.writeUInt32BE(limit + 1, offset);
    verify(prior.args, oversized, "limits.exceeded");
  }
  verify(prior.args.with(3, "unsigned"), prior.input, "invalid-arguments");
  verify(prior.args.with(1, "live"), prior.input, "invalid-arguments");
  verify(prior.args, Buffer.concat([prior.input, Buffer.of(0)]), "invalid-wire");
  verify(prior.args, prior.input.subarray(0, -1), "invalid-wire");
  replyCheck(subjectOf(file("late.svb")), file("early.reply"), "row.id");
  const digests = Object.fromEntries(
    Object.entries(files).map(([name, body]) => [name, hash("sha256", body)]),
  );
  return { pins, files: digests, trials };
}

async function capture(fixed: boolean, path?: string) {
  const options = fixed ? ["--fixed-vectors", "--timed-intake"] : ["--timed-intake"];
  const child = spawn(process.execPath, ["tests/generate-views.ts", ...options], {
    stdio: ["pipe", "pipe", "inherit"],
    timeout: 120000,
  });
  const exited = once(child, "close");
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  const read = async () => {
    const r = await lines.next();
    assert(!r.done, "incomplete response from test signer");
    return parse(r.value);
  };
  try {
    const data = fieldsOf(await read());
    const bytes = (key: string) => Buffer.from(textOf(data[key]), "base64");
    const pins = {
      definition: bytes("pin").toString("hex"),
      election: bytes("code").toString("hex"),
    };
    const files = Object.fromEntries(
      Object.entries(inputs).map(([name, key]) => [name, bytes(key)]),
    );
    const result = await observe(pins, files, async (subject, code, time) => {
      child.stdin.write(JSON.stringify({ subject, code, where: "window", time }) + "\n");
      return Buffer.from(textOf(await read()), "base64");
    });
    child.stdin.end();
    assert.equal((await exited)[0], 0);
    if (fixed) {
      assert.deepEqual(result.pins, fixedPins);
      assert.deepEqual(result.files, fixedFiles);
      await checkSeededRetry(pins, bytes("locked"), bytes("accepted"), bytes("admitted"));
    }
    if (path !== undefined) {
      mkdirSync(path);
      for (const [name, body] of Object.entries(files)) writeFileSync(join(path, name), body);
      writeFileSync(join(path, "observed.json"), JSON.stringify(result, null, 2) + "\n");
    }
  } finally {
    child.stdin.destroy();
    child.kill();
  }
}

const flags = process.argv.slice(2);
if (flags.length === 2 && flags[0] === "--capture" && flags[1]) {
  await capture(false, flags[1]);
} else if (flags[0] === "--fixed-vectors" && flags.length <= 2) {
  await capture(true, flags[1]);
} else {
  assert.equal(flags.length, 0);
  const manifest = fieldsOf(parse(readFileSync(join(archive, "observed.json"), "utf8")));
  const pins = fieldsOf(manifest["pins"]);
  const files = Object.fromEntries(
    [...Object.keys(inputs), "early.reply", "late.reply"].map((name) => [
      name,
      readFileSync(join(archive, name)),
    ]),
  );
  assert.deepEqual(
    await observe(
      { definition: textOf(pins["definition"]), election: textOf(pins["election"]) },
      files,
    ),
    manifest,
  );
}
console.log(
  "Signed intake refusals matched both log boundaries. Only the in-window control entered the witnessed log.",
);
