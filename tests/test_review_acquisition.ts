// Crash each source on either side of its journal commit, then retry the acquisition.
import assert from "node:assert/strict";
import { join } from "node:path";
import { fieldsOf, item } from "./helpers.ts";
import { digest } from "./review-fixture.ts";
import { witnessRotation } from "./review-witness-rotation.ts";
import { runReviewRotation } from "./review-rotation.ts";
import {
  withAcquisition,
  type Acquisition,
  type ReviewRequest,
  type Side,
} from "./review-acquisition.ts";

const names = ["left", "right"] as const;
const sides = [0, 1] as const;
const cuts = ["before-commit", "after-commit"] as const;

function confirmed(h: Acquisition, request: ReviewRequest, replies: [Buffer, Buffer]): void {
  const result = h.assess(request, ...replies);
  assert.equal(result.status, "assessed");
  assert.equal(result.report["satisfied"], true);
  const assessment = fieldsOf(result.report["assessment"]);
  for (const side of sides) {
    const outcome = fieldsOf(assessment[names[side]]);
    assert.equal(outcome["threshold"], 2);
    assert.equal(outcome["quorum"], true);
    assert.deepEqual(outcome["inWindow"], side === 0 ? [0, 1] : [1, 2]);
    assert.deepEqual(outcome["source"], {
      issuedAt: 1800000022,
      inWindow: true,
      keyDigest: digest(request.keys[side]).toString("hex"),
      packetDigest: digest(side === 0 ? h.f.valid : h.f.renewed).toString("hex"),
    });
  }
}

function interruption(h: Acquisition, side: Side, cut: (typeof cuts)[number]): void {
  const peer = side === 0 ? 1 : 0;
  const packets = [h.f.valid, h.f.renewed] as const;
  const initial = h.request();
  const peerReply = h.deliver(peer, initial, packets[peer]);
  const failed = h.attempt(side, initial, packets[side], undefined, cut);
  assert.equal(failed.status, 75, failed.stderr.toString());
  assert.equal(failed.stdout.length, 0);
  const partial: [Buffer | undefined, Buffer | undefined] = [undefined, undefined];
  partial[peer] = peerReply;
  assert.deepEqual(h.assess(initial, ...partial), { status: "incomplete" });

  // A new worker process probes the old journal. Its response is a test control;
  // the reviewer has already abandoned this pair, including the healthy peer's reply.
  const probe = h.attempt(side, initial, packets[side]);
  if (cut === "before-commit") {
    assert.equal(probe.status, 0, probe.stderr.toString());
    assert.equal(probe.stdout.subarray(0, 4).toString(), "SVS1");
    assert.deepEqual(probe.stdout.subarray(3417), packets[side]);
  }
  for (const source of sides) {
    const consumed =
      source === side && cut === "after-commit"
        ? probe
        : h.attempt(source, initial, packets[source]);
    assert.equal(consumed.status, 1);
    assert.equal(consumed.stdout.length, 0);
    assert.equal(consumed.stderr.toString().trim(), "challenge-consumed");
  }

  const fresh = h.request();
  assert.deepEqual(fresh.keys, initial.keys);
  assert.equal(
    new Set([...initial.challenges, ...fresh.challenges].map((b) => b.toString("hex"))).size,
    4,
  );
  const replies: [Buffer, Buffer] = [
    h.deliver(0, fresh, packets[0]),
    h.deliver(1, fresh, packets[1]),
  ];
  confirmed(h, fresh, replies);
  const mixed: [Buffer, Buffer] = [...replies];
  mixed[peer] = peerReply;
  assert.deepEqual(h.assess(fresh, ...mixed), { status: "refused", reason: "source.signature" });
  console.log(
    `${names[side]} ${cut}: old challenge ${cut === "before-commit" ? "available" : "consumed"}; fresh pair verified; previous peer response refused.`,
  );
}

function missingAndCorrupt(h: Acquisition): void {
  for (const side of sides) {
    const request = h.request();
    const peer = side === 0 ? 1 : 0;
    const packets = [h.f.valid, h.f.renewed] as const;
    const other = h.deliver(peer, request, packets[peer]);
    const unavailable = h.sourceCommand(
      [
        "deliver",
        join(h.dirs[side], "absent-source"),
        h.f.pin,
        h.f.election,
        request.challenges[side].toString("hex"),
        "1800000022",
      ],
      packets[side],
    );
    assert.equal(unavailable.status, 69);
    assert.equal(unavailable.stderr.toString().trim(), "source-unavailable");
    assert.equal(unavailable.stdout.length, 0);
    const partial: [Buffer | undefined, Buffer | undefined] = [undefined, undefined];
    partial[peer] = other;
    assert.deepEqual(h.assess(request, ...partial), { status: "incomplete" });

    const fresh = h.request();
    const pair: [Buffer, Buffer] = [
      h.deliver(0, fresh, packets[0]),
      h.deliver(1, fresh, packets[1]),
    ];
    const corrupt = pair[side];
    // Change a signature byte while preserving the signed issue time and embedded record.
    corrupt[12] = corrupt.readUInt8(12) ^ 1;
    assert.deepEqual(h.assess(fresh, ...pair), { status: "refused", reason: "source.signature" });
  }
  console.log(
    "Both absent sources left the review incomplete; both damaged deliveries refused source.signature.",
  );
}

const cases = sides.flatMap((side) =>
  cuts.map((cut) => ({ name: names[side] + "-" + cut.split("-")[0], side, cut })),
);
const args = process.argv.slice(2);
if (args.length === 0) {
  withAcquisition((h) => {
    for (const test of cases) interruption(h, test.side, test.cut);
    missingAndCorrupt(h);
    witnessRotation(h);
  });
  runReviewRotation();
  console.log("Both source rotations, locked witness quorums, and signed time windows verified.");
} else {
  assert.equal(args.length, 2);
  assert.equal(item(args, 0), "--case");
  const name = item(args, 1);
  if (name === "witness-rotation") withAcquisition(witnessRotation);
  else {
    const test = cases.find((entry) => entry.name === name);
    assert(test, "unknown acquisition case");
    withAcquisition((h) => interruption(h, test.side, test.cut));
  }
}
