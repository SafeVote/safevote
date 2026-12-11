// One real SQLite provisioning authority, checkpoint and witness store.
// The request is an external input. Stop at admission, before any key operation.
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SignerAnchor } from "../../remote/format2/count-signer-checkpoint.ts";
import {
  openSignerProvisioning,
  type ProvisioningCheckpoint,
  type ProvisioningUse,
} from "../../remote/format2/signer-provisioning.ts";
import { openWitnessStore, type WitnessStore } from "../../remote/format2/witness-store.ts";
import { item } from "../../tests/helpers.ts";
import { trace } from "./trace.ts";

// Read committed rows from separate connections, including while the signer
// is writing its first row. An uncommitted row must still look like a shell.
function row(path: string, table: "provisioning" | "checkpoint" | "witness") {
  if (!existsSync(path)) return undefined;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    return db.prepare(`SELECT * FROM ${table}`).get() ?? null;
  } finally {
    db.close();
  }
}

const scenarios = [
  "emptyRecovery",
  "intact",
  "missingEmpty",
  "claimCrash",
  "authorityRollback",
  "split",
  "checkpointRollback",
  "lostCheckpoint",
  "fence",
  "cached",
];
const mismatch = /provisioning-mismatch/;
const interruption = Error("interrupted setup");

function replay(dir: string, run: string) {
  const states = trace(dir, "signer-provisioning", "signerProvisioning", run + "Test");
  const base = join(dir, run);
  const path = base + ".authority";
  const signerPath = base + ".signer";
  const checkpointPath = base + ".checkpoint";
  const scopeDigest = "11".repeat(32);
  const binding = { role: "close-witness" as const, scopeDigest, checkpointPath, signerPath };
  let index = 0;
  let expected: SignerAnchor | undefined;
  let candidate = "A";
  let requested = false;
  let loaded = "";
  let phase = "";
  let first = "";
  const claims: string[] = [];
  function check(event: string) {
    const decision = row(path, "provisioning");
    const cp = row(checkpointPath, "checkpoint");
    const local = row(signerPath, "witness");
    function identity(record: NonNullable<typeof cp>) {
      assert(expected);
      assert.equal(record["identity"], expected.identity);
      assert.equal(record["revision"], 0);
      if ("digest" in record) assert.equal(record["digest"], expected.digest);
      return candidate;
    }
    assert.notEqual(decision, null);
    assert.notEqual(cp, null);
    if (cp) assert.equal(cp["custodian"], decision?.["custodian"]);
    const outside =
      decision?.["phase"] === "claimed" ? identity(decision) : (decision?.["phase"] ?? "");
    const checkpoint = cp ? (cp["identity"] === null ? "empty" : identity(cp)) : "";
    if (event === "claim") claims.push(candidate);
    if (event === "anchor") first = checkpoint;
    assert.deepEqual(
      item(states, index++),
      {
        event,
        outside,
        checkpoint,
        claims,
        first,
        requested,
        loaded,
        phase,
        candidate: phase ? candidate : "",
        gate: decision?.["fenced"] ? "fenced" : "active",
        signer: local === null ? "shell" : local ? identity(local) : "",
      },
      run + " " + event,
    );
  }

  function authorize(use: ProvisioningUse) {
    if (use === "admit") assert(requested);
    if (use !== "provision") return;
    assert(!requested);
    // The port checks authorization again between committing the claim
    // and advancing the checkpoint. Interrupt here without faking either CAS.
    if (phase === "opened" && row(path, "provisioning")?.["phase"] === "claimed") {
      phase = "claimed";
      check("claim");
      if (run === "claimCrash" || run === "authorityRollback") throw interruption;
    }
  }
  check("init");
  let authority = openSignerProvisioning(path, binding, authorize, true);
  let port: ProvisioningCheckpoint | undefined;
  let signer: WitnessStore | undefined;
  function stop() {
    signer?.close();
    signer = undefined;
    port?.close();
    port = undefined;
    authority.close();
    loaded = phase = "";
  }
  function restart(change?: () => void, event = change ? "restore" : "restart") {
    stop();
    change?.();
    authority = openSignerProvisioning(path, binding, authorize);
    check(event);
  }
  function refuse(work: () => unknown, reason = mismatch) {
    assert.throws(work, reason);
    check("refused");
  }
  function fence() {
    const supervisor = openSignerProvisioning(path, binding, authorize);
    try {
      supervisor.fence();
      check("withdraw");
    } finally {
      supervisor.close();
    }
  }
  function create() {
    const fresh = authority.openCheckpoint(true);
    port = fresh;
    signer = openWitnessStore(
      signerPath,
      {
        snapshot: () => fresh.snapshot(),
        change(prior, next) {
          assert.equal(prior, null);
          if (expected) {
            assert.notEqual(expected.identity, next.identity);
            candidate = "B";
          }
          expected = next;
          phase = "opened";
          check("begin");
          fresh.change(prior, next);
          phase = "anchored";
          check("anchor");
          if (run === "split") throw interruption;
          if (run === "fence") fence();
        },
      },
      scopeDigest,
      true,
    );
    phase = "";
    check("commit");
  }
  try {
    check("authorize");
    authority.createCheckpoint();
    check("checkpoint");
    authority.confirmEmpty();
    check("confirm");
    const empty = readFileSync(checkpointPath);
    const loseCheckpoint = () => rmSync(checkpointPath);
    const loseSigner = () => rmSync(signerPath);
    if (run === "missingEmpty") {
      restart(loseCheckpoint);
      refuse(() => authority.createCheckpoint());
      refuse(() => authority.confirmEmpty());
    } else if (run === "claimCrash" || run === "authorityRollback" || run === "split") {
      const unused = readFileSync(path);
      assert.throws(create, interruption);
      restart();
      if (run === "split") refuse(() => authority.openCheckpoint());
      else restart(loseSigner);
      refuse(() => authority.openCheckpoint(true));
      // B and a retry by A both stop before a new identity is allocated.
      if (run === "claimCrash") refuse(() => authority.openCheckpoint(true));
      if (run === "authorityRollback") {
        // Weaken the custody assumption, leaving every runtime check intact.
        // Rolling the authority back too admits B. Stop before either signer anchors.
        restart(() => writeFileSync(path, unused), "authorityRestore");
        assert.throws(create, interruption);
        assert.deepEqual(claims, ["A", "B"]);
      }
    } else {
      if (run === "emptyRecovery") {
        restart();
        refuse(() => authority.openCheckpoint());
      }
      create();
      if (run === "checkpointRollback") {
        restart(() => writeFileSync(checkpointPath, empty));
        refuse(() => authority.openCheckpoint());
        restart(loseSigner);
        refuse(() => authority.openCheckpoint(true));
      } else if (run === "lostCheckpoint") {
        restart(loseCheckpoint);
        refuse(() => authority.createCheckpoint());
        refuse(() => authority.openCheckpoint(), /ENOENT/);
      } else if (run === "fence") {
        const original = port;
        assert(original);
        refuse(() => original.publish());
      } else {
        assert(port);
        port.publish();
        loaded = "A";
        check("publish");
        requested = true;
        check("request");
        if (run === "intact") {
          restart();
          port = authority.openCheckpoint();
          signer = openWitnessStore(signerPath, port, scopeDigest);
          port.publish();
          loaded = "A";
          check("publish");
        }
        if (run === "cached") {
          fence();
          // Only this weakened model step uses a stale publication.
          const stale = port;
          assert.throws(() => stale.admit(), mismatch);
          assert.equal(item(states, index++)["event"], "admit");
        } else {
          port.admit();
          check("admit");
        }
      }
    }
    assert.equal(index, states.length);
    return index;
  } finally {
    stop();
  }
}

const dir = mkdtempSync(join(tmpdir(), "signer-provisioning-"));
try {
  const total = scenarios.reduce((n, run) => n + replay(dir, run), 0);
  console.log(
    `Signer provisioning: ${scenarios.length} traces, ${total - 1} matching states and one refused stale admission.`,
  );
} finally {
  rmSync(dir, { recursive: true, force: true });
}
