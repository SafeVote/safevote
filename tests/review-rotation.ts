// A reviewer's archived requests, delivery key rotations and local clock readings.
// Election authority keys and witness thresholds stay fixed in these public test records.
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fieldsOf } from "./helpers.ts";
import { withAcquisition, type Acquisition, type ReviewRequest } from "./review-acquisition.ts";
import { digest } from "./review-fixture.ts";

const now = 1800000022,
  age = 10,
  skew = 1;
type Pair = readonly [Buffer, Buffer];
const sideNames = ["left", "right"] as const;

function acquire(h: Acquisition, packets: Pair, times: readonly [number, number] = [now, now]) {
  // request() snapshots the independently enrolled keys for this acquisition.
  const request = h.request();
  const deliveries: Pair = [
    h.deliver(0, request, packets[0], times[0]),
    h.deliver(1, request, packets[1], times[1]),
  ];
  return { request, deliveries, packets, times };
}

function assess(h: Acquisition, request: ReviewRequest, deliveries: Pair) {
  return h.assess(request, deliveries[0], deliveries[1], now, age, skew);
}

type Capture = ReturnType<typeof acquire>;
interface WitnessWindow {
  inWindow: number[];
  stale: number[];
  future: number[];
}
const leftOK: WitnessWindow = { inWindow: [0, 1], stale: [], future: [] };
const rightOK: WitnessWindow = { inWindow: [1, 2], stale: [], future: [] };
function check(
  h: Acquisition,
  c: Capture,
  windows: readonly [WitnessWindow, WitnessWindow] = [leftOK, rightOK],
  sourceTimely: readonly [boolean, boolean] = [true, true],
) {
  const result = assess(h, c.request, c.deliveries);
  assert.equal(result.status, "assessed");
  const { report } = result;
  assert.deepEqual(report["policy"], { now, maxAge: age, futureSkew: skew, sourcesRequired: true });
  const sides = fieldsOf(report["assessment"]);
  for (const i of [0, 1] as const) {
    const window = windows[i];
    assert.deepEqual(sides[sideNames[i]], {
      threshold: 2,
      ...window,
      quorum: window.inWindow.length >= 2,
      source: {
        issuedAt: c.times[i],
        inWindow: sourceTimely[i],
        keyDigest: digest(c.request.keys[i]).toString("hex"),
        packetDigest: digest(c.packets[i]).toString("hex"),
      },
    });
  }
  assert.equal(
    report["satisfied"],
    windows.every((w) => w.inWindow.length >= 2) && sourceTimely.every(Boolean),
  );
  return result;
}

function rotate(h: Acquisition, previous: Capture, side: 0 | 1) {
  const old = previous.request.keys[side];
  const current = h.rotate(side);
  assert.notDeepEqual(old, current);
  const replay = h.attempt(side, previous.request, previous.packets[side], previous.times[side]);
  assert.equal(replay.status, 1);
  assert.equal(replay.stderr.toString(), "challenge-consumed\n");
  assert.equal(replay.stdout.length, 0);
  const next = acquire(h, previous.packets);
  assert.deepEqual(next.request.keys[side], current);
  const other = side === 0 ? 1 : 0;
  assert.deepEqual(next.request.keys[other], previous.request.keys[other]);
  check(h, next);
  // Only replace the key list. Each response, challenge and public election pin
  // remains exactly as originally acquired, including the opposite source.
  for (const [capture, substituted] of [
    [previous, next],
    [next, previous],
  ] as const) {
    const wrong = { ...capture.request, keys: substituted.request.keys };
    assert.deepEqual(assess(h, wrong, capture.deliveries), {
      status: "refused",
      reason: "source.signature",
    });
  }
  return next;
}

function copiedFiles(h: Acquisition, capture: Capture) {
  const directory = mkdtempSync(join(tmpdir(), "safevote-review-copy-"));
  try {
    const readCopy = (i: 0 | 1) => {
      const path = join(directory, sideNames[i] + ".svs");
      writeFileSync(path, capture.deliveries[i]);
      const mtime = now + (i === 0 ? -86400 : 86400);
      utimesSync(path, mtime, mtime);
      assert.equal(statSync(path).mtimeMs, mtime * 1000);
      return readFileSync(path);
    };
    const copies: Pair = [readCopy(0), readCopy(1)];
    check(h, { ...capture, deliveries: copies });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function runReviewRotation(): void {
  withAcquisition((h) => {
    const packets: Pair = [h.f.valid, h.f.renewed];
    const original = acquire(h, packets);
    check(h, original);
    const leftRotated = rotate(h, original, 0);
    const bothRotated = rotate(h, leftRotated, 1);
    copiedFiles(h, bothRotated);
    // Reloading the archived keys and deliveries still verifies the original evidence
    // at its recorded review time. It makes no additional signing request.
    check(h, original);

    check(h, acquire(h, packets, [now - age - 1, now]), [leftOK, rightOK], [false, true]);
    check(h, acquire(h, packets, [now, now + skew + 1]), [leftOK, rightOK], [true, false]);
    check(h, acquire(h, [h.f.future, h.f.renewed]), [
      { inWindow: [1], stale: [], future: [0] },
      rightOK,
    ]);
    check(h, acquire(h, [h.f.valid, h.f.old]), [leftOK, { inWindow: [1], stale: [0], future: [] }]);
  });
}
