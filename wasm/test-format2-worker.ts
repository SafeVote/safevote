import assert from "node:assert/strict";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { tallyFixture } from "../tests/tally-fixture.ts";
import type { Page } from "../tests/browser.ts";

export async function testWorkerLifecycle(page: Page, wasm: string, thread: string): Promise<void> {
  const { pin, election, valid, wrongTotal } = tallyFixture();
  const declared = (offset: number, count: number) => {
    const packet = Buffer.from(valid);
    packet.writeUInt32BE(count, offset);
    return packet;
  };
  // Vary the roll count, first frame length and final boundary on a
  // signed packet. Only inputs go to the page.
  const cases: [Buffer, string][] = [
    [Buffer.alloc(0), "invalid-wire"],
    [valid.subarray(0, -1), "invalid-wire"],
    [Buffer.concat([valid, Buffer.of(0)]), "invalid-wire"],
    [declared(12, 0), "limits.exceeded"],
    [declared(12, 0xffffffff), "limits.exceeded"],
    [declared(32, 0xffffffff), "limits.exceeded"],
    [wrongTotal, "tally.combine"],
    [valid, ""],
  ];
  const expected = cases.map(([packet, reason]) => {
    const child = runPublicVerifier(
      ".lake/build/bin/safevote",
      ["verify-disposition", "test", pin, election],
      packet,
      1 << 20,
    );
    if (child.error) throw child.error;
    assert.equal(child.status, reason ? 1 : 0, child.stderr.toString());
    if (reason) assert.equal(child.stdout.toString(), "refuse " + reason + "\n");
    assert.equal(child.stdout.at(-1), 10);
    return [...child.stdout.subarray(0, -1)];
  });
  const replies = await page.evaluate(
    async ({ encoded, source, definition, code, packets }) => {
      const { createFormat2Worker: open } = Format2Worker;
      const unbase64 = window.atob.bind(window);
      const decode = (text: string) => Uint8Array.from(unbase64(text), (c) => c.charCodeAt(0));
      const binary = decode(encoded);
      const d = decode(definition),
        e = decode(code);
      const limits = { depth: 16, size: 65536 };
      const input = Uint8Array.of(9, 0, 8).subarray(1, 2);
      const digest = new Uint8Array(32);
      const expect = async (promise: Promise<unknown>, message: string): Promise<void> => {
        try {
          await promise;
        } catch (error) {
          if (error instanceof Error && (error.message === message || error.name === message))
            return;
          throw error;
        }
        throw Error("expected rejection " + message + " after " + stopped.size + " terminations");
      };
      const RealWorker = Worker;
      const started = new Set<Worker>();
      const stopped = new Set<Worker>();
      globalThis.Worker = class extends RealWorker {
        constructor(url: string | URL, options?: WorkerOptions) {
          super(url, options);
          started.add(this);
        }
        override terminate(): void {
          if (stopped.has(this)) throw Error("terminated worker twice");
          stopped.add(this);
          super.terminate();
        }
      };
      try {
        const already = new AbortController();
        already.abort();
        await expect(open(binary, source, { signal: already.signal }), "AbortError");
        for (const timeoutMs of [-1, 0, 0.5, NaN, Infinity, 2 ** 31])
          await expect(open(binary, source, { timeoutMs }), "invalid-format2-worker");
        await expect(open(new Uint8Array(16 * 1024 * 1024 + 1), source), "invalid-format2-worker");
        await expect(open(binary, "x".repeat(1048577)), "invalid-format2-worker");
        if (started.size > 0) throw Error("allocated before checking bounds");
        const startup = new AbortController();
        const starting = open(binary, source, { signal: startup.signal });
        startup.abort();
        await expect(starting, "AbortError");
        await expect(open(new Uint8Array(8), source), "wasm-reply");
        await expect(open(binary, "/* silent worker */", { timeoutMs: 20 }), "wasm-timeout");

        // A worker fault must not relay arbitrary text or leave a reusable session.
        const broken = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : {ok:false,error:'x'.repeat(2048)}})`,
        );
        await expect(broken.check("item", limits, input), "wasm-reply");
        await expect(broken.check("item", limits, input), "wasm-closed");
        const misplaced = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' :
          {ok:true,tracker:new Uint8Array(32),root:new Uint8Array(32),index:1}})`,
        );
        await expect(
          misplaced.verifyRecorded("test", digest, digest, new Uint8Array(24)),
          "wasm-reply",
        );
        await expect(misplaced.check("item", limits, input), "wasm-closed");
        const misplacedAmended = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' :
          {ok:true,tracker:new Uint8Array(32),root:new Uint8Array(32),index:8}})`,
        );
        const amended = new Uint8Array(24);
        amended.set(new TextEncoder().encode("SVD1"), 4);
        new DataView(amended.buffer).setUint32(0, 20);
        new DataView(amended.buffer).setUint32(12, 10);
        await expect(
          misplacedAmended.verifyAmendedBallot("test", digest, digest, amended),
          "wasm-reply",
        );
        await expect(misplacedAmended.check("item", limits, input), "wasm-closed");
        const invalidReport = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode('{"size":10}')})`,
        );
        await expect(
          invalidReport.verifyDefinition("test", digest, digest, amended.subarray(4)),
          "wasm-reply",
        );
        await expect(invalidReport.check("item", limits, input), "wasm-closed");
        const badCanvass = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode('{"selected":[]}')})`,
        );
        await expect(badCanvass.verifyAmendedCanvass("test", digest, digest, input), "wasm-reply");
        await expect(badCanvass.check("item", limits, input), "wasm-closed");
        // A worker that echoes the input must never return it to the caller.
        for (const method of ["checkPending", "checkPendingPair"] as const) {
          const echo = await open(
            binary,
            `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : data.job.bytes})`,
          );
          await expect(echo[method]("test", digest, digest, input), "wasm-reply");
          await expect(echo.check("item", limits, input), "wasm-closed");
        }
        // An observer acknowledgement is a single exact line without a
        // terminator. Neither live mode nor a truncated packet can succeed.
        const observer = new Uint8Array(46);
        observer.set(new TextEncoder().encode("SVJ1"), 32);
        new DataView(observer.buffer).setUint32(36, 2);
        observer.set(new TextEncoder().encode("{}SVA1"), 40);
        const authenticated = '{"check":"authenticated"}';
        const timed = new Uint8Array(24 + observer.length);
        timed.set(observer, 24);
        const overflow = timed.slice();
        new DataView(overflow.buffer).setBigUint64(8, 1n << 53n);
        const recent = '{"check":"recent"}';
        const outside = '{"check":"outside-window"}';
        for (const [method, mode, packet, reply] of [
          ["verifyObserverHistory", "test", observer.subarray(0, 42), authenticated],
          ["verifyObserverHistory", "live", observer, authenticated],
          ["verifyObserverHistory", "test", observer, '{"check":"authenticated","extra":true}'],
          ["verifyObserverHistory", "test", observer, authenticated + "\n"],
          ["verifyObserverHistory", "test", observer, recent],
          ["assessObserverHistory", "test", timed, authenticated],
          ["assessObserverHistory", "test", timed, '{"check":"recent","extra":true}'],
          ["assessObserverHistory", "test", timed, outside + "\n"],
          ["assessObserverHistory", "test", timed.subarray(0, -1), recent],
          ["assessObserverHistory", "test", overflow, outside],
          ["assessObserverHistory", "live", timed, recent],
        ] as const) {
          const badObserver = await open(
            binary,
            `onmessage = ({data}) => postMessage({id:data.id,
          value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode(${JSON.stringify(reply)})})`,
          );
          await expect(badObserver[method](mode, digest, digest, packet), "wasm-reply");
          await expect(badObserver.check("item", limits, input), "wasm-closed");
        }
        const badOpening = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode('{"quorum":true}')})`,
        );
        await expect(badOpening.verifyOpening("test", digest, digest, input), "wasm-reply");
        await expect(badOpening.check("item", limits, input), "wasm-closed");
        const badAdmissions = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode('{"ballots":[]}')})`,
        );
        await expect(badAdmissions.verifyAdmissions("test", digest, digest, input), "wasm-reply");
        await expect(badAdmissions.check("item", limits, input), "wasm-closed");
        // A well-shaped reply for a different pair of views must also close the session.
        const wrongViews = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' :
          {ok:true,earlierSize:8,laterSize:11,earlierRoot:new Uint8Array(32),laterRoot:new Uint8Array(32)}})`,
        );
        const earlier = new Uint8Array(24);
        const later = new Uint8Array(24);
        new DataView(earlier.buffer).setUint32(4, 8);
        new DataView(later.buffer).setUint32(4, 10);
        await expect(
          wrongViews.verifyExtension("test", digest, digest, earlier, later),
          "wasm-reply",
        );
        await expect(wrongViews.check("item", limits, input), "wasm-closed");
        const wrongTally = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode(JSON.stringify({
          root:'0'.repeat(64), size:14, canvassRoot:'1'.repeat(64), counted:0, votingUnknown:[],
          canvassUnknown:[], contests:[{id:'city', unknown:[], groups:[]}]
        }))})`,
        );
        const frame = new Uint8Array(32);
        new DataView(frame.buffer).setUint32(4, 15);
        new DataView(frame.buffer).setUint32(28, 1);
        await expect(wrongTally.verifyTally("test", digest, digest, frame), "wasm-reply");
        await expect(wrongTally.check("item", limits, input), "wasm-closed");
        // A tally has no individual dispositions. Even a matching size and
        // contest count must not let it pass for a disposition report.
        const noBallots = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
          value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode(JSON.stringify({
            root:'0'.repeat(64),size:16,canvassRoot:'1'.repeat(64),counted:0,votingUnknown:[],
            canvassUnknown:[],contests:[{id:'city',unknown:[],groups:[]}]
          }))})`,
        );
        await expect(noBallots.verifyDisposition("test", d, e, frame), "wasm-reply");
        await expect(noBallots.check("item", limits, input), "wasm-closed");
        const wrongAmendedTally = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' : new TextEncoder().encode(JSON.stringify({
          root:'0'.repeat(64), size:14, canvassRoot:'1'.repeat(64), counted:0, votingUnknown:[],
          canvassUnknown:[], contests:[{id:'city', unknown:[], groups:[]}]
        }))})`,
        );
        // Shape-valid for size 14, but the nested SVC1 has size 16
        // and this request appends one count entry.
        const nested = new Uint8Array(64);
        const header = new DataView(nested.buffer);
        header.setUint32(4, 1);
        header.setUint32(8, 52);
        header.setUint32(52, 16);
        await expect(
          wrongAmendedTally.verifyAmendedTally("test", digest, digest, nested),
          "wasm-reply",
        );
        await expect(wrongAmendedTally.check("item", limits, input), "wasm-closed");
        // A plausible size for just the left packet cannot establish agreement.
        const wrongAgreement = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' :
          new TextEncoder().encode("agreed " + '0'.repeat(64) + " 16")})`,
        );
        const different = frame.slice();
        new DataView(different.buffer).setUint32(4, 16);
        await expect(
          wrongAgreement.verifyAgreement("test", digest, digest, frame, different),
          "wasm-reply",
        );
        await expect(wrongAgreement.check("item", limits, input), "wasm-closed");
        const wrongAmendedAgreement = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:data.id,
        value:data.job.kind === 'init' ? 'ready' :
          new TextEncoder().encode("agreed " + '0'.repeat(64) + " 17")})`,
        );
        const differentSuffix = nested.slice();
        new DataView(differentSuffix.buffer).setUint32(4, 2);
        await expect(
          wrongAmendedAgreement.verifyAmendedAgreement(
            "test",
            digest,
            digest,
            nested,
            differentSuffix,
          ),
          "wasm-reply",
        );
        await expect(wrongAmendedAgreement.check("item", limits, input), "wasm-closed");
        const stale = await open(
          binary,
          `onmessage = ({data}) => postMessage({id:1,
        value:data.job.kind === 'init' ? 'ready' : true})`,
        );
        await expect(stale.verifyInclusion(0, 1, digest, [], digest), "wasm-reply");
        const cancel = new AbortController();
        const active = await open(binary, source, { signal: cancel.signal });
        await expect(
          active.check("item", limits, new Uint8Array(1048577)),
          "invalid-format2-input",
        );
        await expect(
          active.check("item", { ...limits, depth: 65 }, input),
          "invalid-format2-input",
        );
        if (
          await active.verifyConsistency(
            1,
            1,
            digest,
            digest,
            Array.from({ length: 65 }, () => digest),
          )
        )
          throw Error("oversize proof accepted");
        const next = await open(binary, source, { timeoutMs: 120000 });
        const real = packets.at(-1);
        if (!real) throw Error("missing signed packet");
        const running = active.verifyDisposition("test", d, e, decode(real));
        // Cancelling a real verification must not disturb another worker.
        const concurrent = next.check("item", limits, input);
        const busy = active.verifyInclusion(0, 1, digest, [], digest);
        await expect(busy, "wasm-busy");
        cancel.abort();
        await expect(running, "AbortError");
        await expect(active.check("item", limits, input), "wasm-closed");
        active.close();

        if (!(await concurrent).ok) throw Error("unrelated worker interrupted");
        const large = new Uint8Array(16 * 1024 * 1024 + 1);
        await expect(next.verifyDisposition("test", d, e, large), "invalid-format2-input");
        const atLimit = await next.verifyDisposition("test", d, e, large.subarray(1));
        if (new TextDecoder().decode(atLimit) !== "refuse invalid-wire")
          throw Error("bounded evidence did not reach Lean");
        const answers = [];
        for (const packet of packets) {
          const bytes = decode(packet);
          const view = large.subarray(1, 1 + bytes.length);
          view.set(bytes);
          const result = next.verifyDisposition("test", d, e, view);
          view.fill(0);
          answers.push([...(await result)]);
        }
        const check = next.check("item", limits, input);
        input[0] = 255;
        const accepted = await check;
        if (
          !accepted.ok ||
          accepted.consumed !== 1 ||
          input.byteLength !== 1 ||
          binary.byteLength === 0
        )
          throw Error("worker failed to snapshot the public byte range");
        const refusal = await next.check("item", limits, input);
        if (refusal.ok) throw Error("changed byte accepted");
        const last = next.verifyConsistency(1, 1, digest, digest, []);
        next.close();
        next.close();
        await expect(last, "wasm-closed");
        if (started.size !== stopped.size) throw Error("worker survived session");
        return answers;
      } finally {
        globalThis.Worker = RealWorker;
        for (const worker of started) if (!stopped.has(worker)) worker.terminate();
      }
    },
    {
      encoded: wasm,
      source: thread,
      definition: Buffer.from(pin, "hex").toString("base64"),
      code: Buffer.from(election, "hex").toString("base64"),
      packets: cases.map(([packet]) => packet.toString("base64")),
    },
  );
  assert.deepEqual(replies, expected);
}
