// Byte-for-byte native parity before and after the option reorder and key
// change. All signed fixtures are public. No secret input reaches this test.
import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { closedAmendedFixture } from "../tests/closed-amended-fixture.ts";
import { amendedTallyFixture } from "../tests/amended-tally-fixture.ts";
import { amendedFixture } from "../tests/amended-fixture.ts";
import type { Page } from "../tests/browser.ts";
import { item, parse } from "../tests/helpers.ts";
import { witnessedPlatformFixture } from "../tests/test_witnessed_platform.ts";
import { openingFixture } from "../tests/opening-fixture.ts";

export async function testOpening(page: Page, wasm: string, thread: string): Promise<void> {
  const f = openingFixture();
  const pin = f.pin.toString("hex");
  const election = f.code.toString("hex");
  const empty = {
    root: f.emptyRoot,
    size: 7,
    guardians: [],
    threshold: 2,
    quorum: false,
    zeroReports: [],
  };
  await compare(page, wasm, thread, { pin, election }, "verifyOpening", [
    [f.empty, empty],
    [f.partial, { ...empty, root: f.partialRoot, size: 8, guardians: [1] }],
    [
      f.full,
      {
        root: f.fullRoot,
        size: 10,
        guardians: [1, 2],
        threshold: 2,
        quorum: true,
        zeroReports: [{ position: 8, size: 8 }],
      },
    ],
    [f.missing, "row.missing"],
    [f.extra, "encoding.shape"],
    [f.swapped, "row.body-digest"],
    [f.wrongNote, "log.root"],
    [f.admissions, "invalid-wire"],
    [f.full.subarray(0, -1), "invalid-wire"],
    [f.full, "definition.invalid", { mode: "live" }],
    [f.full, "row.body-digest", { pin: election }],
    [f.full, "lock.code", { election: pin }],
  ]);
}

export async function testAdmissions(page: Page, wasm: string, thread: string): Promise<void> {
  const f = amendedFixture();
  const cases: [Buffer, string?][] = [
    [item(f.prefixes, 2)],
    [f.valid],
    [f.stale, "ballot.state"],
    [f.retired, "ballot.credential"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ];
  await compare(page, wasm, thread, f, "verifyAdmissions", cases);
  const platform = witnessedPlatformFixture();
  await compare(
    page,
    wasm,
    thread,
    { pin: platform.pin.toString("hex"), election: platform.code.toString("hex") },
    "verifyAdmissions",
    [[platform.good], [platform.bad, "credential.webauthn"]],
  );
}

export async function testAmendedCanvass(page: Page, wasm: string, thread: string): Promise<void> {
  const f = closedAmendedFixture();
  await compare(page, wasm, thread, f, "verifyAmendedCanvass", [
    [f.valid],
    [f.accepted],
    [f.rejected],
    [f.wrongVoting, "log.fingerprint"],
    [f.wrongCanvass, "log.fingerprint"],
    [f.late, "close.order"],
    [f.wrongTarget, "decision.target"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ]);
}

export async function testAmendedTally(page: Page, wasm: string, thread: string): Promise<void> {
  const f = amendedTallyFixture();
  await compare(page, wasm, thread, f, "verifyAmendedTally", [
    [f.valid],
    [f.accepted],
    [f.empty],
    [f.wrongTotal, "tally.combine"],
    [f.extraPart, "tally.group"],
    [f.substituted, "proof.share"],
    [f.wrongFingerprint, "log.fingerprint"],
    [f.staleShares, "proof.share"],
    [f.valid.subarray(0, -1), "invalid-wire"],
    [Buffer.of(0), "invalid-wire"],
  ]);
}

async function compare(
  page: Page,
  wasm: string,
  thread: string,
  f: { pin: string; election: string },
  method: "verifyOpening" | "verifyAdmissions" | "verifyAmendedCanvass" | "verifyAmendedTally",
  cases: [Buffer, (string | object)?, { mode?: "live"; pin?: string; election?: string }?][],
): Promise<void> {
  const command = {
    verifyOpening: "verify-opening",
    verifyAdmissions: "verify-admissions",
    verifyAmendedCanvass: "verify-amended-canvass",
    verifyAmendedTally: "verify-amended-tally",
  }[method];
  const requests = cases.map(([input, answer, other]) => ({
    input,
    answer,
    mode: other?.mode ?? ("test" as const),
    pin: other?.pin ?? f.pin,
    code: other?.election ?? f.election,
  }));
  const expected = requests.map(({ input, answer, mode, pin, code }) => {
    const { status, error, stdout, stderr } = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, mode, pin, code],
      input,
      1 << 20,
    );
    if (error) throw error;
    assert.equal(status, typeof answer === "string" ? 1 : 0, stderr.toString());
    assert.match(stdout.toString(), /^[^\r\n]+\n$/);
    const raw = stdout.subarray(0, -1);
    if (typeof answer === "string") assert.equal(raw.toString(), "refuse " + answer);
    else if (answer) assert.deepEqual(parse(raw.toString()), answer);
    return [...raw];
  });
  const replies = await page.evaluate(
    async (data) => {
      const bytes = (text = data.wasm) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
      const binary = bytes();
      const pin = bytes(data.pin),
        code = bytes(data.code);
      const direct = await SafeVoteFormat2.createFormat2(binary);
      const worker = await Format2Worker.createFormat2Worker(binary, data.thread, {
        timeoutMs: 120000,
      });
      const answers: number[][][] = [];
      try {
        for (const client of [direct, worker]) {
          const empty = new Uint8Array(0);
          for (const [d, e, packet] of [
            [pin.slice(1), code, empty],
            [pin, new Uint8Array(33), empty],
            [pin, code, new Uint8Array(16 * 1024 * 1024 + 1)],
          ] as const) {
            try {
              await client[data.method]("test", d, e, packet);
              throw Error("accepted invalid public evidence input");
            } catch (error) {
              if (!(error instanceof RangeError) || error.message !== "invalid-format2-input")
                throw error;
            }
          }
          const results: Uint8Array[] = [];
          for (const request of data.packets) {
            const packet = bytes(request.encoded);
            const pending = client[data.method](
              request.mode,
              bytes(request.pin),
              bytes(request.code),
              packet,
            );
            packet.fill(0);
            results.push(await pending);
          }
          // Reading all replies at the end checks ownership across reactor calls.
          answers.push(results.map((reply) => Array.from(reply)));
        }
      } finally {
        worker.close();
      }
      return answers;
    },
    {
      wasm,
      thread,
      method,
      pin: Buffer.from(f.pin, "hex").toString("base64"),
      code: Buffer.from(f.election, "hex").toString("base64"),
      packets: requests.map(({ mode, input, pin, code }) => ({
        mode,
        encoded: input.toString("base64"),
        pin: Buffer.from(pin, "hex").toString("base64"),
        code: Buffer.from(code, "hex").toString("base64"),
      })),
    },
  );
  assert.deepEqual(replies, [expected, expected]);
}
