// Exclusive to generate-views --private-canvass. Both branches share the
// signed election, the three real ballot trackers and the private inventory.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { frameAdmissions, type AdmissionsView } from "./amended-fixture.ts";
import { fieldsOf, item, itemsOf, parse, textOf } from "./helpers.ts";
import { decode } from "./reference/cbor.ts";
import { treeHash } from "./reference/log.ts";

function array(bytes: Buffer) {
  const decoded = decode({ depth: 16, size: 1 << 20 }, bytes);
  assert(decoded.ok);
  return itemsOf(decoded.value);
}
function digest(value: unknown): Buffer {
  assert(value instanceof Uint8Array && value.length === 32);
  return Buffer.from(value);
}
const root = (entries: Buffer[]) => Buffer.from(treeHash(entries)).toString("hex");
const reviewers = ["office-private-north", "office-private-south"];
const provisional = "office-paper-return-601";
const paperGrant = "office-paper-credential-221";

// Independently calculate the ordered source pins, as in test_reconcile.py.
const pinSource = (label: string, body: unknown) =>
  hash("sha256", "SafeVote/reconcile-1/" + label + "\0" + JSON.stringify(body));

interface Opening {
  person: string;
  salt: Buffer;
}

export function checkPrivateCanvass(
  pin: string,
  code: string,
  view: AdmissionsView,
  openings: Opening[],
  commitment: (salt: Buffer, person: string) => Buffer,
  close: (
    handle: Buffer,
    status: string,
    reason: string,
    wrongKey: boolean,
  ) => {
    packet: Buffer;
    body: Buffer;
    tally: () => { good: Buffer; wrong: Buffer; entries: Buffer[] };
  },
): void {
  function inspect(command: string, packet: Buffer, reason?: string) {
    const result = runPublicVerifier(
      ".lake/build/bin/safevote",
      [command, "test", pin, code],
      packet,
    );
    if (result.error) throw result.error;
    const output = result.stdout.toString();
    assert.equal(result.status, reason ? 1 : 0, result.stderr.toString() + output);
    if (reason) {
      assert.equal(output, "refuse " + reason + "\n");
      return {};
    }
    return fieldsOf(parse(output));
  }
  const admissions = inspect("verify-admissions", frameAdmissions(view));
  const receipts = itemsOf(admissions["ballots"]).map(fieldsOf);
  assert.equal(receipts.length, 3);
  assert.equal(admissions["replacements"], 1);
  // Identify owners by opening the commitment in the authenticated roll,
  // without relying on the order in which private registration records arrived.
  function identify(opening: Opening) {
    const expected = commitment(opening.salt, opening.person);
    const matches = view.leaves
      .map(([leaf]) => array(leaf))
      .filter((leaf) => digest(leaf[5]).equals(expected));
    assert.equal(matches.length, 1, "registration opening mismatch");
    const leaf = item(matches, 0);
    return {
      person: opening.person,
      handle: digest(leaf[0]),
      style: textOf(leaf[2]),
      unit: textOf(leaf[3]),
    };
  }
  const roll = openings.toReversed().map(identify);
  assert.throws(
    () => identify({ ...item(openings, 0), salt: item(openings, 1).salt }),
    /registration opening mismatch/,
  );
  const [west1, east, west2] = receipts.map((receipt, i) => {
    const [body, credential] = item(view.ballots, i);
    const header = array(body);
    const tag = itemsOf(header[0]);
    assert.equal(tag[0], "public");
    const handle = digest(tag[1]);
    const owner = roll.find((account) => account.handle.equals(handle));
    assert(owner);
    const key = digest(header[1]).toString("hex");
    assert.equal(key, hash("sha256", credential));
    assert.equal(header[3], BigInt(Number(receipt["revision"])));
    assert.equal(header[4], owner.style);
    return {
      person: owner.person,
      unit: owner.unit,
      style: owner.style,
      handle,
      tracker: textOf(receipt["tracker"]),
      revision: String(receipt["revision"]),
      key,
      receipt,
    };
  });
  assert(west1 && east && west2);
  const [oldHandle, oldKey, newKey, effect] = array(item(view.replacements, 0)[1]);
  assert.deepEqual(digest(oldHandle), west1.handle);
  assert.deepEqual(west2.handle, west1.handle);
  assert.equal(digest(oldKey).toString("hex"), west1.key);
  assert.equal(digest(newKey).toString("hex"), west2.key);
  assert.notEqual(west1.key, west2.key);
  assert.equal(effect, "void-earlier");
  const subject = west2;
  const remote = (r: typeof subject, epoch: string, received: string) => [
    code,
    r.tracker,
    r.person,
    r.unit,
    r.style,
    "remote",
    r.key,
    epoch,
    r.revision,
    received,
  ];
  // Example precedence and grant windows are private custodian inputs.
  // The public log authenticates ordering and ownership, not those times.
  const plan = [
    code,
    "trial-policy",
    "100",
    "200",
    ["provisional", "remote", "mail", "backup", "in-person"],
    reviewers,
    roll.map((r) => [r.person, r.unit, r.style, "eligible"]),
    [
      [west1.key, subject.person, "remote", "100", "140"],
      [west2.key, subject.person, "remote", "140", "200"],
      [east.key, east.person, "remote", "100", "200"],
      [paperGrant, subject.person, "provisional", "100", "200"],
    ],
  ];
  const inventory = [
    remote(west1, "100", "120"),
    remote(east, "100", "130"),
    remote(west2, "140", "150"),
    [
      code,
      provisional,
      subject.person,
      subject.unit,
      subject.style,
      "provisional",
      paperGrant,
      "100",
      "1",
      "160",
    ],
  ];
  const signOff = (verdict: string) =>
    reviewers.map((reviewer) => [
      code,
      provisional,
      subject.person,
      reviewer,
      verdict,
      "private-case-finding",
    ]);
  const planPin = pinSource("plan", plan);
  const inventoryPin = pinSource("inventory", [planPin, inventory]);
  const reviewPin = (reviews: string[][]) => pinSource("adjudication", [inventoryPin, reviews]);
  function reconcile(reviews: string[][], retained: string, error?: string) {
    const checked = spawnSync(
      "lake",
      ["env", "lean", "--run", "ReconcileMain.lean", "check", planPin, inventoryPin, retained],
      {
        input: JSON.stringify(["sv-reconcile-1", plan, inventory, reviews]),
        encoding: "utf8",
        timeout: 30000,
      },
    );
    if (checked.error) throw checked.error;
    assert.equal(checked.status, error ? 1 : 0, checked.stdout + checked.stderr);
    const reply = fieldsOf(parse(checked.stdout));
    if (error) {
      assert.deepEqual(reply, { version: 1, ok: false, error });
      return {};
    }
    assert.equal(reply["ok"], true);
    const result = fieldsOf(reply["result"]);
    assert.equal(result["election"], code);
    return result;
  }
  const approve = signOff("accept");
  const decline = signOff("reject");
  reconcile(decline, reviewPin(approve), "adjudication-mismatch");
  const partial = approve.slice(0, 1);
  reconcile(partial, reviewPin(partial), "pending-review");
  for (const reviews of [approve, decline]) {
    const privateResult = reconcile(reviews, reviewPin(reviews));
    const disposition = itemsOf(privateResult["decisions"])
      .map(itemsOf)
      .find((row) => row[0] === subject.tracker);
    assert(disposition);
    const barred = disposition[1] === "channel-precedence";
    assert.deepEqual(
      disposition,
      barred
        ? [subject.tracker, "channel-precedence", provisional]
        : [subject.tracker, "effective", subject.tracker],
    );
    assert.equal(barred, reviews === approve);
    assert.deepEqual(privateResult["effective"], [
      east.tracker,
      barred ? provisional : subject.tracker,
    ]);
    const effective = new Set(itemsOf(privateResult["effective"]).map(textOf));
    const remoteWinners = receipts
      .map((r) => textOf(r["tracker"]))
      .filter((tracker) => effective.has(tracker))
      .toSorted();
    const agreesWithOffice = (report: Record<string, unknown>) => {
      const selected = itemsOf(report["selected"])
        .map((r) => textOf(fieldsOf(r)["tracker"]))
        .toSorted();
      assert.deepEqual(selected, remoteWinners, "private and public selections differ");
    };
    const status = barred ? "not-counted" : "accepted";
    const reason = barred ? "reason.other-channel" : "reason.eligible";
    const signed = close(subject.handle, status, reason, false);
    assert.deepEqual(array(signed.body).slice(0, 4), [
      Uint8Array.from(subject.handle),
      [],
      status,
      reason,
    ]);
    const publicResult = inspect("verify-amended-canvass", signed.packet);
    agreesWithOffice(publicResult);
    assert.deepEqual(
      publicResult["selected"],
      barred ? [east.receipt] : [subject.receipt, east.receipt],
    );
    const tally = signed.tally();
    assert.equal(tally.entries.length, 17);
    assert.equal(publicResult["root"], root(tally.entries.slice(0, -1)));
    const finalResult = inspect("verify-amended-tally", tally.good);
    // East's signed ballot survives the canvass, but its city part was voided.
    // West's replacement supplies the sole city vote when the paper return loses.
    const group = { cells: [{ unit: "ward", category: "voter" }], ballots: 1, totals: [0, 1] };
    assert.deepEqual(finalResult, {
      root: root(tally.entries),
      size: 17,
      canvassRoot: root(tally.entries.slice(0, 15)),
      counted: remoteWinners.length,
      votingUnknown: [],
      canvassUnknown: [],
      contests: [{ id: "city", unknown: [], groups: barred ? [] : [group] }],
    });
    inspect("verify-amended-tally", tally.wrong, "tally.group");
    const artifacts = [
      signed.packet,
      tally.good,
      tally.wrong,
      Buffer.from(JSON.stringify(publicResult)),
      Buffer.from(JSON.stringify(finalResult)),
    ];
    for (const marker of [
      ...openings.flatMap((o) => [o.person, o.salt, o.salt.toString("hex")]),
      ...reviewers,
      provisional,
      paperGrant,
      "private-case-finding",
      "trial-policy",
    ]) {
      for (const artifact of artifacts) assert(!artifact.includes(marker));
    }
    if (barred) {
      // Public signatures alone cannot establish that the office named the
      // right person. A genuine ruling for the OTHER handle is publicly
      // valid but gives the opposite selected tracker to the private review.
      const wrongTarget = close(east.handle, status, reason, false);
      const other = inspect("verify-amended-canvass", wrongTarget.packet);
      assert.deepEqual(other["selected"], [subject.receipt]);
      assert.throws(() => agreesWithOffice(other), /private and public selections differ/);
      inspect(
        "verify-amended-canvass",
        close(subject.handle, status, reason, true).packet,
        "decision.signature",
      );
    }
  }
  console.log(
    "Both provisional rulings matched the signed canvass and final tally. Each contrary contribution was refused.",
  );
}
