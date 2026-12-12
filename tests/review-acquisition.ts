// Two local source workers deliver the pinned public SVT1 example to the native reviewer.
import assert from "node:assert/strict";
import { spawnSync, type SpawnSyncReturns } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, mkdirSync, mkdtempSync, openSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { MAX_REVIEW_BYTES } from "../clients/typescript/review-response.ts";
import { fieldsOf, parse } from "./helpers.ts";
import { clockPolicy, digest, frameReview } from "./review-fixture.ts";
import { witnessQuorumsFixture } from "./witness-quorums-fixture.ts";

export type Side = 0 | 1;
type Pair = readonly [Buffer, Buffer];
type Cut = "before-commit" | "after-commit";
type ElectionPins = Pick<ReturnType<typeof witnessQuorumsFixture>, "pin" | "election">;
export interface ReviewRequest extends ElectionPins {
  keys: Pair;
  challenges: Pair;
}
type Outcome =
  | { status: "assessed"; report: Record<string, unknown> }
  | { status: "refused"; reason: string }
  | { status: "incomplete" };
export interface Acquisition {
  f: ReturnType<typeof witnessQuorumsFixture>;
  sourceCommand(args: string[], input?: Buffer): SpawnSyncReturns<Buffer>;
  dirs: readonly [string, string];
  keys: Pair;
  rotate(side: Side): Buffer;
  request(keys?: Pair, election?: ElectionPins): ReviewRequest;
  attempt(
    side: Side,
    request: ReviewRequest,
    packet: Buffer,
    issued?: number,
    cut?: Cut,
  ): SpawnSyncReturns<Buffer>;
  deliver(side: Side, request: ReviewRequest, packet: Buffer, issued?: number): Buffer;
  assess(
    request: ReviewRequest,
    left: Buffer | undefined,
    right: Buffer | undefined,
    now?: number,
    age?: number,
    skew?: number,
  ): Outcome;
}

const exampleTime = 1800000022;

function success(result: SpawnSyncReturns<Buffer>): Buffer {
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.stderr.length, 0);
  return result.stdout;
}

export function withAcquisition<T>(run: (h: Acquisition) => T): T {
  const f = witnessQuorumsFixture();
  // Exact input bytes retained from 4d6f5845, before any operator signs a delivery.
  assert.equal(
    digest(f.valid).toString("hex"),
    "287a50a7f431a73aab5dc0e8cf05f08b6b033b59c42025a76386483d057c04b5",
  );
  assert.equal(
    digest(f.renewed).toString("hex"),
    "7647151fc48b1e490ca4c391b7a6b5d983e403b8891d0f9ab08606ee55cea097",
  );
  const root = mkdtempSync(join(tmpdir(), "safevote-acquisition-"));
  try {
    // A worker may fail before it reads a packet. A regular file lets us retain
    // its status and stderr even when an unread packet would fill a stdin pipe.
    const publicInput = join(root, "public-input.svt");
    function sourceCommand(args: string[], input?: Buffer): SpawnSyncReturns<Buffer> {
      writeFileSync(publicInput, input ?? Buffer.alloc(0), { mode: 0o600 });
      const fd = openSync(publicInput, "r");
      try {
        const result = spawnSync(
          process.execPath,
          ["--disable-warning=ExperimentalWarning", "tests/review-source.ts", ...args],
          { stdio: [fd, "pipe", "pipe"], maxBuffer: 17 * 1024 * 1024 },
        );
        if (result.error) throw result.error;
        assert.equal(result.signal, null);
        return result;
      } finally {
        closeSync(fd);
      }
    }
    const dirs = [join(root, "left"), join(root, "right")] as const;
    for (const dir of dirs) mkdirSync(dir, { mode: 0o700 });
    function key(side: Side, command: "init" | "rotate"): Buffer {
      const raw = success(sourceCommand([command, dirs[side]]));
      assert.equal(raw.length, 2049);
      assert.deepEqual(success(sourceCommand(["key", dirs[side]])), raw);
      return raw;
    }
    let keys: Pair = [key(0, "init"), key(1, "init")];
    const used = new Set<string>();
    function fresh(): Buffer {
      for (;;) {
        const challenge = randomBytes(32);
        const hex = challenge.toString("hex");
        if (used.has(hex) || challenge.every((byte) => byte === 0)) continue;
        used.add(hex);
        return challenge;
      }
    }
    function attempt(
      side: Side,
      request: ReviewRequest,
      packet: Buffer,
      issued = exampleTime,
      cut?: Cut,
    ) {
      const args = [
        "deliver",
        dirs[side],
        request.pin,
        request.election,
        request.challenges[side].toString("hex"),
        String(issued),
      ];
      if (cut) args.push(cut);
      return sourceCommand(args, packet);
    }
    return run({
      sourceCommand,
      dirs,
      f,
      get keys() {
        return keys;
      },
      rotate(side) {
        const next = key(side, "rotate");
        keys = side === 0 ? [next, keys[1]] : [keys[0], next];
        return next;
      },
      request(pinned = keys, election = f) {
        return {
          pin: election.pin,
          election: election.election,
          keys: [Buffer.from(pinned[0]), Buffer.from(pinned[1])],
          challenges: [fresh(), fresh()],
        };
      },
      attempt,
      deliver(side, request, packet, issued) {
        return success(attempt(side, request, packet, issued));
      },
      assess(request, left, right, now = exampleTime, age = 10, skew = 1) {
        if (left === undefined || right === undefined) return { status: "incomplete" };
        const policy = Buffer.concat([
          clockPolicy(false, now, age, skew),
          request.keys[0],
          request.challenges[0],
          request.keys[1],
          request.challenges[1],
        ]);
        const output = runPublicVerifier(
          ".lake/build/bin/safevote",
          ["verify-review", "test", request.pin, request.election, policy.toString("hex")],
          frameReview(left, right),
          MAX_REVIEW_BYTES + 1,
        );
        if (output.error) throw output.error;
        assert.equal(output.signal, null);
        assert.equal(output.stderr.length, 0);
        const text = output.stdout.toString();
        if (output.status === 1) {
          const match = /^refuse ([a-zA-Z0-9.-]+)\n$/.exec(text);
          assert(match?.[1], text);
          return { status: "refused", reason: match[1] };
        }
        assert.equal(output.status, 0, text);
        return { status: "assessed", report: fieldsOf(parse(text)) };
      },
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
