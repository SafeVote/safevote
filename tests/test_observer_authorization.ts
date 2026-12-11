// Two genuine observer keys sign the same checkpoint. Only the office's
// independently retained current decision may be handed to voters.
import assert from "node:assert/strict";
import { execFile, execFileSync, spawnSync } from "node:child_process";
import { hash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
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

function officeRequest(operation: string, fields: string[]) {
  const packet = Buffer.concat(
    fields.map((value) => {
      const data = Buffer.from(value);
      const length = Buffer.alloc(4);
      length.writeUInt32BE(data.length);
      return Buffer.concat([length, data]);
    }),
  );
  const verifier = join(import.meta.dirname, "..", ".lake", "build", "bin", "safevote");
  const reply = spawnSync(verifier, ["office-approval", operation, "test", definition, election], {
    input: packet,
    encoding: "utf8",
  });
  assert.ifError(reply.error);
  assert.equal(reply.stderr, "");
  return reply;
}

function scope(name: string, sample = name, historyFile = "history.sva") {
  // Keep both test secrets temporarily to exercise actual cross-role key reuse.
  const history = join(import.meta.dirname, "..", "scripts", "observer_history.py");
  const notice = observerNotice(pins, read(name + ".pub"));
  if (sample === name) save(name + ".json", notice);
  const fields = fieldsOf(parse(notice.toString()));
  const identity = textOf(fields["identity"]);
  const source = textOf(fields["source"]);
  save(
    sample + ".allowed",
    identity + ' namespaces="safevote-observer-history-v1" ' + publicKey(name + ".pub") + "\n",
  );
  const inputs = [definition, election, identity, source];
  const args = [...inputs, sample + ".allowed", historyFile];
  const attestation = sample + ".attestation";
  const bundle = sample + ".svj";
  execFileSync(
    "python3",
    ["-IB", history, "sign", ...args, "2026-04-03T08:09:10Z", name, attestation],
    { cwd },
  );
  execFileSync("python3", ["-IB", history, "bundle", ...args, attestation, bundle], { cwd });
  return [...inputs, name + ".pub", name + ".json", bundle, "office.pub"];
}

function inventory() {
  return readdirSync(cwd, { recursive: true, encoding: "utf8" })
    .toSorted((a, b) => a.localeCompare(b))
    .map((name) => {
      const info = lstatSync(join(cwd, name));
      return { name, mode: info.mode, ino: info.ino, digest: info.isFile() ? digest(name) : null };
    });
}

function run(args: string[], output = "refused", message?: string) {
  const before = inventory();
  const creates = args[0] === "approve" || args[0] === "distribute";
  const changesRegister = args[0] === "advance" || args[0] === "pause";
  const writes = creates || changesRegister || args[0] === "initialize";
  const outputs = [output];
  if (writes && !creates) outputs.push(item(args, args.indexOf("--reviewer") + 1));
  if (args[0] === "initialize" || args[0] === "pause") {
    const authority = item(args, args.indexOf("--pause-store") + 1);
    outputs.push(authority, authority + ".interlock");
  }
  const destination = creates ? ["--output", output] : [];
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
    const expected = message.replace("DIGEST", () => digest(output)) + "\n";
    if (args[0] === "initialize") {
      assert(reply.stdout.startsWith(expected));
      assert.match(reply.stdout.slice(expected.length), /^Pause ID [0-9a-f]{64}\.\n$/);
    } else assert.equal(reply.stdout, expected);
    if (args[0] === "distribute") {
      assert.deepEqual(read(output), read(item(args, args.indexOf("--authorization") + 1)));
      assert.equal(digest(output), item(args, args.indexOf("--current-digest") + 1));
    }
    if (writes)
      for (const file of outputs) assert.equal(lstatSync(join(cwd, file)).mode & 0o777, 0o600);
  } else assert.equal(reply.stdout, "");
  // A successful retry can remove the interrupted authority's rollback journal.
  // Never allow a new journal, or any changes on refusal.
  const recovered =
    args[0] === "pause" ? item(args, args.indexOf("--pause-store") + 1) + "-journal" : undefined;
  assert.deepEqual(
    inventory().filter((entry) => !message || !writes || !outputs.includes(entry.name)),
    before.filter(
      (entry) =>
        !message || !changesRegister || (!outputs.includes(entry.name) && entry.name !== recovered),
    ),
  );
  return reply.stdout;
}

function usageRefusal(args: string[]) {
  const before = inventory();
  const result = spawnSync("python3", ["-IB", script, ...args, "--output", "unexpected"], {
    cwd,
    encoding: "utf8",
    timeout: 120000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 2, args.join(" "));
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /usage:/);
  assert.deepEqual(inventory(), before);
}

function previous(number: string, file: string, pin = digest(file)) {
  return ["--prior-revision", number, "--prior-authorization", file, "--prior-digest", pin];
}

function approve(inputs: string[], prior: string, signingKey = "office", file = "first") {
  const from = prior === "0" ? ["--prior-revision", "0"] : previous(prior, file);
  return ["approve", ...inputs, ...from, "--signing-key", signingKey];
}

function review(inputs: string[], from: string[], proposal: string) {
  return ["review", ...inputs, ...from, "--authorization", proposal];
}

function candidate(inputs: string[], approval: string) {
  return [...inputs.slice(4, 7), approval];
}

function compare(
  scopeInputs: string[],
  prior: string[],
  left: string[],
  right: string[],
  result?: "same-approval" | "same-statement" | "signed-disagreement",
) {
  const args = [
    "compare",
    ...scopeInputs.slice(0, 4),
    item(scopeInputs, 7),
    ...prior,
    "--first",
    ...left,
    "--second",
    ...right,
  ];
  if (!result) return run(args);
  return run(
    args,
    undefined,
    canonical({
      result,
      revision: 2,
      previousSha256: digest("first"),
      firstSha256: digest(item(left, 3)),
      secondSha256: digest(item(right, 3)),
    }).trimEnd(),
  );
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

function race(args: string[]) {
  return new Promise<string>((resolve, reject) => {
    execFile(
      "python3",
      ["-IB", script, ...args],
      { cwd, timeout: 120000, encoding: "utf8", maxBuffer: 1024 },
      (error, stdout, stderr) => {
        if (error?.code === 1 && !stdout && stderr === "Could not authorize observer notice.\n")
          resolve("");
        else if (error || stderr) reject(error ?? Error(stderr));
        else resolve(stdout);
      },
    );
  });
}

function registerFiles(file: string) {
  return [
    "--pause-store",
    join("authority", file),
    "--reviewer",
    join("independent", file),
    "--register",
    file,
  ];
}

function initialize(old: string[], file: string) {
  const paths = registerFiles(file);
  const reply = run(
    ["initialize", ...distribute(old, "1", "first").slice(1), ...paths],
    file,
    `Initialized register at revision 1 with SHA-256 ${digest("first")}.`,
  );
  const match = /Pause ID ([0-9a-f]{64})/.exec(reply);
  assert(match);
  return ["--pause-id", item(match, 1), ...paths];
}

function retainedPair(old: string[], current: string[], path: string, throughThird = false) {
  const pairArgs = initialize(old, path);
  const retain = (prior: string, from: string, name: string) => {
    run(
      [
        "advance",
        ...review(current, previous(prior, from), name).slice(1),
        "--next-digest",
        digest(name),
        ...pairArgs,
      ],
      path,
      `Advanced register to revision ${Number(prior) + 1} with SHA-256 ${digest(name)}.`,
    );
  };
  retain("1", "first", "second");
  if (throughThird) retain("2", "second", "third");
  return pairArgs;
}

async function checkRegister(old: string[], current: string[]) {
  const path = "distribution.sqlite";
  const original = distribute(old, "1", "first");
  run([...original, "--pause-id", "0".repeat(64), ...registerFiles(path)]);
  const register = initialize(old, path);
  run(["initialize", ...original.slice(1), ...registerFiles(path)]);
  const prior = previous("1", "first");
  const advance = (
    files: string[],
    name: string,
    expected = digest(name),
    destination = register,
  ) => [
    "advance",
    ...review(files, prior, name).slice(1),
    "--next-digest",
    expected,
    ...destination,
  ];
  run(
    [...distribute(old, "1", "first"), ...register],
    "first-copy",
    "Checked distribution copy for revision 1.",
  );
  save("before.sqlite", read(path));
  run(advance(current, "second", digest("fork")));

  // Two independent reviewers can finish verification before either wins.
  const replies = await Promise.all([race(advance(current, "second")), race(advance(old, "fork"))]);
  assert.equal(replies.filter(Boolean).length, 1);
  const [winner, loser] = replies[0]
    ? (["second", "fork"] as const)
    : (["fork", "second"] as const);
  assert.equal(
    replies.find(Boolean),
    `Advanced register to revision 2 with SHA-256 ${digest(winner)}.\n`,
  );
  const inputs = (name: string) => (name === "second" ? current : old);
  const approved = distribute(inputs(winner), "2", winner);
  const handout = [...approved, ...register];
  // Reconcile a lost reply without handing out a copy or changing any file.
  const check = handout.with(0, "check-register");
  run(check, undefined, `Register matches revision 2 with SHA-256 ${digest(winner)}.`);
  run(check.with(check.length - 1, "before.sqlite"));
  run(check.with(2, "0".repeat(64))); // Wrong election, same approval and register.
  run([...original.with(0, "check-register"), ...register]); // Reviewer behind the register.
  run([...distribute(inputs(loser), "2", loser).with(0, "check-register"), ...register]);
  run([...distribute(inputs(loser), "2", loser), ...register]);
  run(advance(inputs(loser), loser));
  const first = candidate(current, "second");
  const pause = [
    "pause",
    ...current.slice(0, 4),
    "office.pub",
    ...prior,
    "--first",
    ...first,
    "--second",
  ];
  run([...pause, ...first, ...register]);
  const inspect = [...pause.with(0, "check-pause"), ...candidate(old, "fork"), ...register];
  const pauseReport = (status: string, ...recordedBy: string[]) =>
    canonical({ status, recordedBy, revision: 2 }).trimEnd();
  // Every run of a read-only command checks the entire directory inventory.
  run(inspect, undefined, pauseReport("no-record"));
  usageRefusal(inspect);
  run([...pause.with(0, "check-pause"), ...first, ...register]);
  run(inspect.with(inspect.indexOf("--pause-id") + 1, "0".repeat(64)));
  run(inspect.with(inspect.indexOf("fork"), "second")); // Wrong key for the second approval.
  usageRefusal(approved);
  usageRefusal([...approved, "--register", path]);
  usageRefusal([...approved, "--reviewer", join("independent", path)]);
  usageRefusal(approved.with(0, "check-copy"));
  usageRefusal([...approved, ...registerFiles(path)]); // No independent ID.
  usageRefusal([...approved, ...register.slice(0, 2), ...register.slice(4)]); // No live store.
  save("independent/corrupt", "damaged");
  save("authority/corrupt", "damaged");
  for (const option of ["--reviewer", "--pause-store"]) {
    const index = handout.indexOf(option) + 1;
    const dir = option === "--reviewer" ? "independent" : "authority";
    run(handout.with(index, join(dir, "missing")));
    run(handout.with(index, join(dir, "corrupt")));
  }
  run(handout.with(handout.indexOf("--pause-id") + 1, "0".repeat(64)));
  const beforePause = read(path);
  const reviewer = join("independent", path);
  const beforeReview = read(reviewer);
  run(handout, "winner-copy", "Checked distribution copy for revision 2.");
  assert.notEqual(digest("winner-copy"), digest("first-copy"));
  run(
    [...pause, ...candidate(old, "fork"), ...register],
    path,
    canonical({
      result: "signed-disagreement",
      revision: 2,
      previousSha256: digest("first"),
      firstSha256: digest("second"),
      secondSha256: digest("fork"),
    }).trimEnd(),
  );
  const complete = pauseReport("complete", "interlock", "pause-store", "reviewer", "register");
  run(inspect, undefined, complete);
  run(inspect.with(inspect.indexOf("second"), "resigned")); // Valid signatures, different conflict.
  run(handout);
  run(check); // Paused at the exact pinned approval.
  usageRefusal(approved);
  run(
    approved.with(0, "check-copy"),
    undefined,
    `Verified approval at revision 2 with SHA-256 ${digest(winner)}.`,
  );
  // Restore the distributor to the active copy at this very same revision.
  // The independently retained pause must still block all three operations.
  writeFileSync(join(cwd, path), beforePause);
  run(inspect, undefined, pauseReport("partial", "interlock", "pause-store", "reviewer"));
  run(handout);
  run(check);
  // Even rolling back both matching mirrors cannot erase the independent stop.
  writeFileSync(join(cwd, reviewer), beforeReview);
  run(inspect, undefined, pauseReport("partial", "interlock", "pause-store"));
  run(handout);
  run(check);
  run(approve(current, "2", "office", winner), "next", "Approved revision 3 with SHA-256 DIGEST.");
  run([
    "advance",
    ...review(current, previous("2", winner), "next").slice(1),
    "--next-digest",
    digest("next"),
    ...register,
  ]);

  // A second register latches a different encoding of the same decision too.
  const other = "paused.sqlite";
  const alternative = initialize(old, other);
  run(
    [...pause, ...candidate(current, "resigned"), ...alternative],
    other,
    canonical({
      result: "same-statement",
      revision: 2,
      previousSha256: digest("first"),
      firstSha256: digest("second"),
      secondSha256: digest("resigned"),
    }).trimEnd(),
  );
  run(
    [...pause.with(0, "check-pause"), ...candidate(current, "resigned"), ...alternative],
    undefined,
    complete,
  );
  run(advance(current, "second", digest("second"), alternative));
}

async function exercise() {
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
  run(approve(old, "1"), "fork", "Approved revision 2 with SHA-256 DIGEST.");
  run(
    approve(current, "2", "office", "second"),
    "third",
    "Approved revision 3 with SHA-256 DIGEST.",
  );
  // Both OpenSSH signatures are valid on the same exact statement. They
  // cannot be used interchangeably as the digest of a future predecessor.
  const alternateSignature = execFileSync(
    "ssh-keygen",
    ["-q", "-Y", "sign", "-n", namespace, "-O", "hashalg=sha256", "-f", "office"],
    { cwd, input: canonical(statement), encoding: "ascii" },
  );
  save("resigned", canonical({ ...statement, signature: alternateSignature }));
  assert.notEqual(digest("second"), digest("resigned"));

  // OpenSSH skips the blob's reserved field when reconstructing the signed
  // bytes. Rewrap such a real signature and verify it under the office policy.
  const blob = Buffer.from(
    alternateSignature.trimEnd().split("\n").slice(1, -1).join(""),
    "base64",
  );
  const reservedAt = 6 + 4 + 4 + 51 + 4 + Buffer.byteLength(namespace);
  assert.equal(blob.readUInt32BE(reservedAt), 0);
  const withReserved = Buffer.concat([
    blob.subarray(0, reservedAt),
    Buffer.from([0, 0, 0, 1, 42]),
    blob.subarray(reservedAt + 4),
  ]);
  const rewrapped = [
    "-----BEGIN SSH SIGNATURE-----",
    withReserved.toString("base64"),
    "-----END SSH SIGNATURE-----",
    "",
  ].join("\n");
  save("rewrapped", canonical({ ...statement, signature: rewrapped }));
  run(
    review(current, previous("1", "first"), "rewrapped"),
    "rewrapped",
    "Verified successor revision 2 with SHA-256 DIGEST.",
  );
  // The public Lean command has to authenticate the signature even when
  // called directly, before the host checks its own allowed_signers policy.
  const officeFields = [
    item(current, 2),
    item(current, 3),
    publicKey("office.pub"),
    publicKey("new.pub"),
    "2",
    digest("first"),
    "",
  ];
  const prepared = officeRequest("prepare", [...officeFields, ""]);
  assert.equal(prepared.status, 0);
  assert.equal(
    textOf(fieldsOf(parse(prepared.stdout))["statement"]),
    Buffer.from(canonical(statement)).toString("base64"),
  );
  for (const armor of [signature, alternateSignature, rewrapped]) {
    const attached = officeRequest("attach", [...officeFields, armor]);
    assert.equal(attached.status, 0);
    assert.equal(
      textOf(fieldsOf(parse(attached.stdout))["approval"]),
      Buffer.from(canonical({ ...statement, signature: armor })).toString("base64"),
    );
  }
  // Every serialized newline costs two JSON bytes. A legal-size armor can
  // otherwise produce a handout too large for the receiving office to read.
  const padded = signature.replace("\n", "\n" + "\n".repeat(4096 - signature.length));
  assert(Buffer.byteLength(canonical({ ...statement, signature: padded })) > 8192);
  for (const fields of [
    [...officeFields, padded],
    [...officeFields.with(5, digest("second")), signature],
    [...officeFields.with(3, publicKey("office.pub")), signature],
    [...officeFields, signature, "trailing frame"],
  ]) {
    assert.equal(officeRequest("attach", fields).status, 1);
  }
  assert.equal(officeRequest("inspect", [...officeFields, read("resigned").toString()]).status, 0);
  assert.equal(
    officeRequest("inspect", [...officeFields, read("resigned").toString().trimEnd()]).status,
    1,
  );

  mkdirSync(join(cwd, "independent"), { mode: 0o700 });
  mkdirSync(join(cwd, "authority"), { mode: 0o700 });
  if (process.argv[2] === "--pause-model") {
    const { replayPause } = await import("../specs/mbt/observer-pause.ts");
    replayPause(cwd, old, current, run);
    return;
  }
  const registered = retainedPair(old, current, "at-second.sqlite");
  if (process.argv[2] === "--model") {
    await checkRegister(old, current);
    const { replayObserver } = await import("../specs/mbt/observer-review.ts");
    // D links to Alt. A has the identical signed statement but a different
    // signature, so D must fail review under A even at the right revision.
    run(
      approve(current, "2", "office", "resigned"),
      "child",
      "Approved revision 3 with SHA-256 DIGEST.",
    );
    run(
      review(current, previous("2", "resigned"), "child"),
      "child",
      "Verified successor revision 3 with SHA-256 DIGEST.",
    );
    save("invalid", canonical({ ...signed, signature: "invalid" }));
    const vectors = {
      R: ["first", old, "1"],
      A: ["second", current, "2"],
      Alt: ["resigned", current, "2"],
      B: ["fork", old, "2"],
      C: ["third", current, "3"],
      D: ["child", current, "3"],
      Bad: ["invalid", current, "2"],
    } as const;
    const atThird = retainedPair(old, current, "at-third.sqlite", true);
    replayObserver(cwd, {
      compare(label, result) {
        const [file, inputs] = vectors[label];
        return compare(
          current,
          previous("1", "first"),
          candidate(current, "second"),
          candidate(inputs, file),
          result,
        );
      },
      review(prior, label, accepted) {
        const [file, inputs, revision] = vectors[label];
        const [predecessor, , priorRevision] = vectors[prior];
        return run(
          review(inputs, previous(priorRevision, predecessor), file),
          file,
          accepted ? `Verified successor revision ${revision} with SHA-256 DIGEST.` : undefined,
        );
      },
      distribute(pin, label, accepted) {
        const [file, inputs] = vectors[label];
        const [retained, , revision] = vectors[pin];
        const out = "copy-" + pin + "-" + label;
        return run(
          [
            ...distribute(inputs, revision, file, digest(retained)),
            ...(pin === "C" ? atThird : registered),
          ],
          out,
          accepted ? `Checked distribution copy for revision ${revision}.` : undefined,
        );
      },
    });
    return;
  }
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

  const approved = distribute(current, "2", "second");
  const release = [...approved, ...registered];
  run(
    approved.with(0, "check-copy"),
    undefined,
    `Verified approval at revision 2 with SHA-256 ${digest("second")}.`,
  );
  function refuseCopy(inputs: string[], revision: string, file: string, pin = digest(file)) {
    const args = distribute(inputs, revision, file, pin);
    run(args.with(0, "check-copy"));
    run([...args, ...registered]);
  }
  run(release, "handout", "Checked distribution copy for revision 2.");
  assert.equal(read("handout").toString(), canonical({ ...statement, signature }));
  assert.notEqual(digest("handout"), digest("new.json"));
  // A valid alternate signature on the same notice still changes the fingerprint.
  refuseCopy(current, "2", "resigned", digest("second"));
  run([...distribute(current, "2", "resigned"), ...registered]);
  run(release, "handout");
  run(approve(current, "1"), "second");
  refuseCopy(old, "2", "first"); // Exact old scope and digest, stale revision.
  refuseCopy(old, "1", "first", digest("second"));
  refuseCopy(current, "3", "second");
  refuseCopy(old, "2", "second"); // Both copies pass their own Lean check.
  // A conflicting genuine approval at the same revision has another digest.
  refuseCopy(old, "2", "fork", digest("second"));

  // Both prior approvals and both successor signatures are genuine. A
  // reviewer has retained "second", while a restored office used "fork".
  run(
    review(current, previous("1", "first"), "second"),
    "second",
    "Verified successor revision 2 with SHA-256 DIGEST.",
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
  // A valid approval on a different branch passes its own pin check.
  // It cannot release a handout against the active registered decision.
  const sibling = distribute(current, "3", "parallel");
  run(
    sibling.with(0, "check-copy"),
    undefined,
    `Verified approval at revision 3 with SHA-256 ${digest("parallel")}.`,
  );
  run([...sibling, ...registered]);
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
  refuseCopy(current, "02", "second");
  run(approve(current, "1", "old"));
  refuseCopy(current.with(7, "old.pub"), "2", "second");
  // Keep the same actual observer key under another name and comment.
  save("alias.pub", publicKey("new.pub") + " office\n");
  run(approve(current.with(7, "alias.pub"), "0", "new"));

  save("changed", canonical({ ...signed, revision: 3 }));
  refuseCopy(current, "3", "changed");
  const wrong = execFileSync(
    "ssh-keygen",
    ["-q", "-Y", "sign", "-n", "safevote-observer-history-v1", "-f", "office"],
    { cwd, input: canonical(statement), encoding: "ascii" },
  );
  save("other-namespace", canonical({ ...statement, signature: wrong }));
  refuseCopy(current, "2", "other-namespace");
  save("trailing", Buffer.concat([read("second"), Buffer.of(10)]));
  save("oversize", Buffer.alloc(8193));
  symlinkSync("second", join(cwd, "linked"));
  for (const name of ["trailing", "oversize", "linked"]) refuseCopy(current, "2", name);

  save("changed-notice", Buffer.concat([read("new.json"), Buffer.of(10)]));
  save("damaged", read("new.svj").subarray(0, -1));
  // A different valid sample has no bearing on the office's decision.
  save("later.sva", item(prefixes, 1));
  const later = scope("new", "later", "later.sva");
  assert.notEqual(digest("later.svj"), digest("new.svj"));
  const prior = previous("1", "first");
  const left = candidate(current, "second");
  const right = candidate(old, "fork");
  compare(current, prior, left, candidate(later, "second"), "same-approval");
  compare(current, prior, left, right, "signed-disagreement");
  compare(current, prior, right, left, "signed-disagreement");

  compare(current, prior, left, candidate(current, "resigned"), "same-statement");

  // Reject rather than claiming conflict if either input fails. The valid
  // side must not escape on its own, even when both approvals are identical.
  compare(current, prior, left, left.with(2, "damaged"));
  compare(current, prior, left.with(2, "old.svj"), left);
  compare(current, prior, left, right.with(3, "second"));
  compare(current, prior, left.with(3, "other-namespace"), right);
  compare(current, prior, left, left.with(1, "changed-notice"));
  compare(current, prior, left, candidate(current, "third"));
  compare(
    current,
    previous("2", "second"),
    candidate(current, "third"),
    candidate(current, "parallel"),
  );
  compare(current, previous("1", "first", digest("fork")), left, right);
  compare(current.with(3, "other-source"), prior, left, right);
  compare(current.with(7, "old.pub"), prior, left, right);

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
    refuseCopy(changed, "2", "second");
  }
  console.log(
    "Office notices checked against signed samples, pinned rotation and competing successors.",
  );
}

try {
  await exercise();
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
