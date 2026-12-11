// Two genuine observer keys sign the same checkpoint. Only the office's
// independently retained current decision may be handed to voters.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  lstatSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { amendedFixture } from "./amended-fixture.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { observerNotice } from "./observer-fixture.ts";

const cwd = mkdtempSync(join(tmpdir(), "sv-office-"));
const script = join(import.meta.dirname, "..", "scripts", "observer_authorization.py");
const namespace = "safevote-observer-authorization-v1";
const { pin: definition, election, prefixes } = amendedFixture();
const pins = { definition, election };
const read = (name: string) => readFileSync(join(cwd, name));
const save = (name: string, data: string | Buffer) =>
  writeFileSync(join(cwd, name), data, { flag: "wx", mode: 0o600 });
const digest = (name: string) => hash("sha256", read(name));
const publicKey = (name: string) => read(name).toString().split(/\s+/).slice(0, 2).join(" ");
const canonical = (fields: Record<string, unknown>) =>
  JSON.stringify(fields, Object.keys(fields).toSorted()) + "\n";

function scope(name: string) {
  // Keep both test secrets temporarily to exercise actual cross-role key reuse.
  const history = join(import.meta.dirname, "..", "scripts", "observer_history.py");
  const notice = observerNotice(pins, read(name + ".pub"));
  save(name + ".json", notice);
  const fields = fieldsOf(parse(notice.toString()));
  const identity = textOf(fields["identity"]);
  const source = textOf(fields["source"]);
  save(
    name + ".allowed",
    identity + ' namespaces="safevote-observer-history-v1" ' + publicKey(name + ".pub") + "\n",
  );
  const inputs = [definition, election, identity, source];
  const args = [...inputs, name + ".allowed", "history.sva"];
  const attestation = name + ".attestation";
  const bundle = name + ".svj";
  execFileSync(
    "python3",
    ["-IB", history, "sign", ...args, "2026-04-03T08:09:10Z", name, attestation],
    { cwd },
  );
  execFileSync("python3", ["-IB", history, "bundle", ...args, attestation, bundle], { cwd });
  return [...inputs, name + ".pub", name + ".json", bundle, "office.pub"];
}

function inventory() {
  return readdirSync(cwd)
    .toSorted()
    .map((name) => {
      const info = lstatSync(join(cwd, name));
      return { name, mode: info.mode, ino: info.ino, digest: info.isFile() ? digest(name) : null };
    });
}

function run(args: string[], output = "refused", message?: string) {
  const before = inventory();
  const readOnly = args[0] === "review";
  const destination = readOnly ? [] : ["--output", output];
  const reply = spawnSync("python3", ["-IB", script, ...args, ...destination], {
    cwd,
    encoding: "utf8",
    timeout: 120000,
    maxBuffer: 1024,
  });
  assert.ifError(reply.error);
  assert.equal(reply.status, message ? 0 : 1, args.join(" "));
  assert.equal(reply.stderr, message ? "" : "Could not authorize observer notice.\n");
  if (message) {
    assert.equal(reply.stdout, message.replace("DIGEST", digest(output)) + "\n");
    if (!readOnly) assert.equal(lstatSync(join(cwd, output)).mode & 0o777, 0o600);
  } else assert.equal(reply.stdout, "");
  assert.deepEqual(
    inventory().filter((entry) => readOnly || !message || entry.name !== output),
    before,
  );
}

function previous(number: string, file: string, pin = digest(file)) {
  return ["--prior-revision", number, "--prior-authorization", file, "--prior-digest", pin];
}

function approve(inputs: string[], prior: string, signingKey = "office", file = "first") {
  const from = prior === "0" ? ["--prior-revision", "0"] : previous(prior, file);
  return ["approve", ...inputs, ...from, "--signing-key", signingKey];
}

function review(inputs: string[], from: string[], candidate: string) {
  return ["review", ...inputs, ...from, "--authorization", candidate];
}

function distribute(inputs: string[], revision: string, file: string, pin = digest(file)) {
  return [
    "distribute",
    ...inputs,
    "--current-revision",
    revision,
    "--authorization",
    file,
    "--current-digest",
    pin,
  ];
}

try {
  save("history.sva", item(prefixes, 0));
  for (const name of ["office", "old", "new"]) {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", name, "-f", name], { cwd });
  }
  const old = scope("old");
  const current = scope("new");
  run(approve(old, "0"), "first", "Approved revision 1 with SHA-256 DIGEST.");
  run(approve(current, "1"), "second", "Approved revision 2 with SHA-256 DIGEST.");
  const signed = fieldsOf(parse(read("second").toString()));
  const signature = textOf(signed["signature"]);
  const statement = {
    format: namespace,
    notice: read("new.json").toString(),
    observerKey: publicKey("new.pub"),
    officeKey: publicKey("office.pub"),
    revision: 2,
    previousSha256: digest("first"),
  };
  assert.equal(read("second").toString(), canonical({ ...statement, signature }));
  save("office.allowed", "office " + publicKey("office.pub") + "\n");
  save("office.sig", signature);
  execFileSync(
    "ssh-keygen",
    [
      "-q",
      "-Y",
      "verify",
      "-f",
      "office.allowed",
      "-I",
      "office",
      "-n",
      namespace,
      "-s",
      "office.sig",
    ],
    { cwd, input: canonical(statement) },
  );

  const release = distribute(current, "2", "second");
  run(release, "handout", "Checked distribution copy for revision 2.");
  assert.deepEqual(read("handout"), read("new.json"));
  run(release, "handout");
  run(approve(current, "1"), "second");
  run(distribute(old, "2", "first")); // Exact old scope and digest, stale revision.
  run(distribute(old, "1", "first", digest("second")));
  run(distribute(current, "3", "second"));
  run(distribute(old, "2", "second")); // Both copies pass their own Lean check.
  // A conflicting genuine approval at the same revision has another digest.
  run(approve(old, "1"), "fork", "Approved revision 2 with SHA-256 DIGEST.");
  run(distribute(old, "2", "fork", digest("second")));

  // Both prior approvals and both successor signatures are genuine. A
  // reviewer has retained "second", while a restored office used "fork".
  run(
    review(current, previous("1", "first"), "second"),
    "second",
    "Verified successor revision 2 with SHA-256 DIGEST.",
  );
  run(
    approve(current, "2", "office", "second"),
    "third",
    "Approved revision 3 with SHA-256 DIGEST.",
  );
  run(
    approve(current, "2", "office", "fork"),
    "parallel",
    "Approved revision 3 with SHA-256 DIGEST.",
  );
  assert.notEqual(digest("third"), digest("parallel"));
  run(
    review(current, previous("2", "second"), "third"),
    "third",
    "Verified successor revision 3 with SHA-256 DIGEST.",
  );
  run(
    review(current, previous("2", "fork"), "parallel"),
    "parallel",
    "Verified successor revision 3 with SHA-256 DIGEST.",
  );
  // The distributor's stale pin is sufficient for a local copy. The reviewer
  // can still reject that successor against their independently held prior.
  run(
    distribute(current, "3", "parallel"),
    "parallel-copy",
    "Checked distribution copy for revision 3.",
  );
  run(review(current, previous("2", "second"), "parallel"));
  run(review(current, previous("2", "fork", digest("second")), "parallel"));
  run(review(current, previous("1", "first"), "third")); // skipped
  run(review(current, previous("2", "second"), "second")); // replay
  run(review(old, ["--prior-revision", "0"], "first")); // no first-contact shortcut
  run(["approve", ...current, "--prior-revision", "1", "--signing-key", "office"]);
  run([
    ...approve(current, "0"),
    "--prior-authorization",
    "first",
    "--prior-digest",
    digest("first"),
  ]);
  run([
    "approve",
    ...current,
    ...previous("2", "fork", digest("second")),
    "--signing-key",
    "office",
  ]);
  // The linked digest itself is covered by the signature.
  const parallel = fieldsOf(parse(read("parallel").toString()));
  save("retargeted", canonical({ ...parallel, previousSha256: digest("second") }));
  run(review(current, previous("2", "second"), "retargeted"));
  run(approve(current, "3", "office", "retargeted"));

  for (const prior of ["-1", "00", "9007199254740991"]) run(approve(current, prior));
  run(distribute(current, "02", "second"));
  run(approve(current, "1", "old"));
  run(distribute(current.with(7, "old.pub"), "2", "second"));
  // Keep the same actual observer key under another name and comment.
  save("alias.pub", publicKey("new.pub") + " office\n");
  run(approve(current.with(7, "alias.pub"), "0", "new"));

  save("changed", canonical({ ...signed, revision: 3 }));
  run(distribute(current, "3", "changed"));
  const wrong = execFileSync(
    "ssh-keygen",
    ["-q", "-Y", "sign", "-n", "safevote-observer-history-v1", "-f", "office"],
    { cwd, input: canonical(statement), encoding: "ascii" },
  );
  save("other-namespace", canonical({ ...statement, signature: wrong }));
  run(distribute(current, "2", "other-namespace"));
  save("trailing", Buffer.concat([read("second"), Buffer.of(10)]));
  save("oversize", Buffer.alloc(8193));
  symlinkSync("second", join(cwd, "linked"));
  for (const name of ["trailing", "oversize", "linked"]) run(distribute(current, "2", name));

  save("changed-notice", Buffer.concat([read("new.json"), Buffer.of(10)]));
  save("damaged", read("new.svj").subarray(0, -1));
  for (const [index, value] of [
    election,
    definition,
    "other",
    "east",
    "old.pub",
    "changed-notice",
    "damaged",
  ].entries()) {
    const changed = current.with(index, value);
    run(approve(changed, "1"));
    run(distribute(changed, "2", "second"));
  }
  console.log(
    "Office authorization checked exact notice bytes, signed samples and pinned rotation.",
  );
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
