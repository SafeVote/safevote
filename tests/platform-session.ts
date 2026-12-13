// Private signing keys stay in the synthetic election generator. The browser
// receives public enrollment and ballot challenges and returns its assertions.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import type { SignedRow } from "../remote/format2/close.ts";
import type { Operators } from "../remote/format2/operator.ts";
import { fieldsOf, parse, textOf } from "./helpers.ts";

export interface PlatformSession {
  pin: Buffer;
  code: Buffer;
  history: Buffer;
  originalCredential: Buffer;
  approved: Buffer;
  policy: Buffer;
  handle: Buffer;
  nonce: Buffer;
  credential: Buffer;
  challenge: Buffer;
  tracker: Buffer;
  oldId: Buffer;
  newId: Buffer;
  statement: Buffer;
  signHybrid(statement: Buffer): Promise<Buffer>;
  signAmendment(statement: Buffer): Promise<Buffer>;
  title: string;
  question: string;
  submissions(ballot: Buffer, wrong: Buffer): Promise<{ good: Buffer; bad: Buffer }>;
  operators: Operators;
  close(): Promise<void>;
}

function field(obj: Record<string, unknown>, name: string, length?: number) {
  const encoded = textOf(obj[name]);
  const value = Buffer.from(encoded, "base64");
  assert(value.length > 0 && value.toString("base64") === encoded, "invalid base64 field " + name);
  if (length !== undefined) assert.equal(value.length, length, name);
  return value;
}

function originalCredential(history: Buffer): Buffer {
  assert.equal(history.toString("ascii", 0, 4), "SVA1");
  assert.deepEqual(
    [4, 8, 12].map((i) => history.readUInt32BE(i)),
    [1, 0, 0],
  );
  let offset = 16;
  for (let i = 0; i < 2; i++) offset += 4 + history.readUInt32BE(offset);
  const credential = history.subarray(offset + 4);
  assert.equal(credential.length, history.readUInt32BE(offset));
  return credential;
}

export async function startPlatformSession(pk: number[]): Promise<PlatformSession> {
  assert(
    pk.length === 65 && pk[0] === 4 && pk.every((b) => Number.isInteger(b) && b >= 0 && b < 256),
  );
  const child = spawn(process.execPath, ["tests/generate-views.ts", "--platform-service"], {
    stdio: ["pipe", "pipe", "inherit"],
  });
  const done = new Promise<number | null>((resolve, reject) => {
    child.once("close", resolve);
    child.once("error", reject);
  });
  // A failed child closes stdout and rejects the pending exchange. Observe a
  // spawn or pipe error even if it arrives before the caller reaches close().
  void done.catch(() => undefined);
  child.stdin.on("error", () => child.kill());
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
  let closing = false;
  let tail: Promise<void> = Promise.resolve();

  function exchange(line: string) {
    assert(!closing, "platform session closed");
    const reply = tail.then(async () => {
      child.stdin.write(line + "\n");
      const result = await lines.next();
      assert(!result.done, "platform generator closed before replying");
      return fieldsOf(parse(result.value));
    });
    // The generator handles one request per line and replies in the same order.
    tail = reply.then(
      () => undefined,
      () => undefined,
    );
    return reply;
  }

  function request(op: keyof Operators | "amend" | "hybrid", input: Buffer) {
    return exchange(JSON.stringify({ op, input: input.toString("base64") }));
  }
  async function row(op: "voting" | "canvass" | "count", input: Buffer): Promise<SignedRow> {
    const reply = await request(op, input);
    return { entry: field(reply, "entry"), body: field(reply, "body") };
  }

  try {
    const hello = await exchange(Buffer.from(pk).toString("base64"));
    const history = field(hello, "history");
    let answering = false;
    return {
      pin: field(hello, "pin", 32),
      code: field(hello, "code", 32),
      history,
      originalCredential: originalCredential(history),
      approved: field(hello, "approved", 32),
      policy: field(hello, "policy"),
      handle: field(hello, "handle", 32),
      nonce: field(hello, "nonce", 32),
      credential: field(hello, "credential"),
      challenge: field(hello, "challenge", 32),
      tracker: field(hello, "tracker", 32),
      oldId: field(hello, "oldId", 32),
      newId: field(hello, "newId", 32),
      statement: field(hello, "statement"),
      async signHybrid(statement) {
        const reply = await request("hybrid", statement);
        if (reply["error"] === "invalid-hybrid-statement") throw Error("invalid-hybrid-statement");
        return field(reply, "signature", 3405);
      },
      async signAmendment(statement) {
        return field(await request("amend", statement), "body");
      },
      title: textOf(hello["title"]),
      question: textOf(hello["question"]),
      async submissions(ballot, wrong) {
        assert(!answering, "platform assertions already supplied");
        answering = true;
        const reply = await exchange(
          JSON.stringify({
            op: "ballots",
            ballot: ballot.toString("base64"),
            wrong: wrong.toString("base64"),
          }),
        );
        const submissions = { good: field(reply, "good"), bad: field(reply, "bad") };
        return submissions;
      },
      operators: {
        voting: (input) => row("voting", input),
        canvass: (input) => row("canvass", input),
        count: (input) => row("count", input),
        async witness(input) {
          return field(await request("witness", input), "note");
        },
      },
      async close() {
        closing = true;
        await tail;
        child.stdin.end();
        assert.equal(await done, 0, "platform generator exited unsuccessfully");
      },
    };
  } catch (error) {
    closing = true;
    child.kill();
    await done.catch(() => undefined);
    throw error;
  }
}
