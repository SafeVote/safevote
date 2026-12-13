"""Reconstruct changes and rehearse activation in disposable repositories with test keys."""
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
import os
import shutil
import socket
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "kit_change.py"
sys.path.insert(0, str(SCRIPT.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_attest
import kit_inventory
import kit_source
from kit_reactor_fixture import fixture as reactor_fixture
from test_kit_attest import action_fixture
from test_kit_manifest import encode, fixture, verifier_fixture

DETAILS = dict(rationale="Check the approved history", requirements=["history continuity"],
               risk="A stale checkpoint can hide rollback", compatibility="No wire or storage change",
               tests=["Replay passed"], recovery="Restore the prior build and check the retained head")


# Pause each isolated CLI at its actual exclusive create until its peer has
# also finished verification. The audit hook observes the call without
# replacing the filesystem operation or changing production code.
RACE_CLI = """
import os, runpy, socket, sys
peer = socket.socket(fileno=int(sys.argv[1]))
peer.settimeout(30)
sys.argv = sys.argv[2:]

def rendezvous(event, args):
    if event == "open" and str(args[0]).endswith(".accepted") and args[2] & os.O_EXCL:
        peer.sendall(b"!")
        if peer.recv(1) != b"!":
            raise RuntimeError("examiner peer disconnected")
        print("both examiners ready", file=sys.stderr)

sys.addaudithook(rendezvous)
runpy.run_path(sys.argv[0], run_name="__main__")
"""


def canonical(value):
    return (json.dumps(value, separators=(",", ":"), sort_keys=True) + "\n").encode("ascii")


class ChangeTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.repo = self.root / "candidate"
        self.details = self.root / "review.json"
        self.record = self.root / "request.json"
        self.details.write_text(json.dumps(DETAILS))

    def git(self, *args):
        return subprocess.check_output(
            ["git", "-C", str(self.repo), "-c", "user.name=Synthetic",
             "-c", "user.email=test@example.invalid", "-c", "commit.gpgSign=false",
             "-c", "tag.gpgSign=false", "-c", "core.hooksPath=/dev/null", *args]
        ).decode().strip()

    def commit(self, message):
        self.git("add", "-A")
        self.git("commit", "-qm", message, "--allow-empty")
        return self.git("rev-parse", "HEAD")

    def fixture(self, algorithm="sha1"):
        self.repo.mkdir()
        self.git("init", "-q", "--object-format=" + algorithm)
        self.git("config", "core.filemode", "true")
        (self.repo / "SafeVote/Format2").mkdir(parents=True)
        (self.repo / "SafeVote/Format2/A.lean").write_text("example : True := trivial\n")
        (self.repo / "executable").touch()
        (self.repo / "binary").write_bytes(b"\0\x82")
        (self.repo / "target").touch()
        self.base = self.commit("baseline")
        (self.repo / "SafeVote/Format2/A.lean").rename(self.repo / "new name\nwith tab\t")
        (self.repo / "executable").chmod(0o755)
        (self.repo / "binary").write_bytes(b"\0\x81")
        (self.repo / "target").unlink()
        (self.repo / "target").symlink_to("binary")
        (self.repo / "package-lock.json").write_text("{}")
        self.candidate = self.commit("candidate")

    def cli(self, command="check", *options, base=None, candidate=None, record=None, error=None,
            raw=False, peer=None):
        launch = [sys.executable, "-IB"]
        if peer is not None:
            launch.extend(["-c", RACE_CLI, str(peer.fileno())])
        result = subprocess.run([*launch, str(SCRIPT), command, base or self.base,
                                 candidate or self.candidate, self.details, record or self.record, *options],
                                cwd=self.repo, capture_output=True, text=True,
                                pass_fds=() if peer is None else (peer.fileno(),))
        if raw:
            return result
        if error is None:
            self.assertEqual(result.returncode, 0, result.stderr)
            return result.stdout if command == "statement" else result.stdout.strip()
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(error, result.stderr)
        self.assertNotIn("private-fixture-setting", result.stderr)
        self.assertNotIn("private-effective.cfg", result.stderr)
        self.assertEqual(result.stdout, "")

    def test_reconstruct_in_another_checkout(self):
        self.fixture()
        digest = self.cli("create")
        raw = self.record.read_bytes()
        doc = json.loads(raw)
        self.assertEqual(raw, canonical(doc))
        self.assertEqual(hashlib.sha256(raw).hexdigest(), digest)
        self.assertEqual(doc["details"], DETAILS)
        for key, oid in [("base", self.base), ("candidate", self.candidate)]:
            self.assertEqual(doc[key], dict(commit=oid, tree=self.git("rev-parse", oid + "^{tree}")))
        changes = doc["changes"]
        self.assertEqual(doc["diff_sha256"], hashlib.sha256(canonical(changes)).hexdigest())
        by_path = {row["path"]: row for row in changes}
        self.assertEqual([row["path"] for row in changes], sorted(by_path))
        self.assertEqual({p: row["status"] for p, row in by_path.items()},
                         {"SafeVote/Format2/A.lean": "D", "new name\nwith tab\t": "A",
                          "binary": "M", "target": "T", "executable": "M", "package-lock.json": "A"})
        old = by_path["SafeVote/Format2/A.lean"]
        self.assertTrue({"cryptography", "proofs", "election-rules"} <= set(old["areas"]))
        self.assertIsNone(old["after"])
        self.assertEqual(old["before"], by_path["new name\nwith tab\t"]["after"])
        self.assertIn("dependencies", by_path["package-lock.json"]["areas"])
        self.assertEqual(by_path["target"]["after"]["mode"], "120000")
        self.assertEqual(by_path["executable"]["before"]["mode"], "100644")
        self.assertEqual(by_path["executable"]["after"]["mode"], "100755")
        self.assertEqual(by_path["binary"]["after"]["oid"], self.git("rev-parse", "HEAD:binary"))

        clone = self.root / "reviewer"
        self.git("clone", "-q", "--local", ".", str(clone))
        self.repo = clone
        self.git("checkout", "-q", "--detach", self.base)
        self.git("config", "diff.renames", "copies")
        self.git("config", "diff.external", "false")
        (clone / "binary").write_text("unrelated local work")
        self.details.write_bytes(canonical(DETAILS))
        self.assertEqual(self.cli(), digest)
        self.cli("create", record=self.root / "other.json", error="HEAD")

    def test_stale_commit_diff_or_details(self):
        self.fixture("sha256")
        self.assertEqual(len(self.candidate), 64)
        self.assertEqual(self.cli("create"), self.cli())
        new = self.commit("same tree with a new commit ID")
        self.cli(candidate=new, error="stale")
        self.cli(base=self.candidate, candidate=self.base, error="stale")
        self.cli(base=self.candidate, error="empty")
        self.cli(candidate="HEAD", error="full lowercase")
        self.cli(candidate=self.candidate[:40], error="exact commit")
        self.cli(base=self.git("rev-parse", "HEAD^{tree}"), error="Git rev-parse")
        raw = self.record.read_bytes()
        doc = json.loads(raw)
        doc["changes"].pop(0)
        doc["diff_sha256"] = hashlib.sha256(canonical(doc["changes"])).hexdigest()
        for edited in (canonical(doc), raw + b"\n"):
            self.record.write_bytes(edited)
            self.cli(error="stale")
        self.record.write_bytes(raw)
        self.details.write_bytes(canonical(dict(DETAILS, tests=["different result"])))
        self.cli(error="stale")

    def review_fixture(self, *, installed=False):
        self.fixture()
        self.kit = self.root / "kit"
        self.manifest = self.root / "manifest.json"
        built = self.root / "built"
        raw = fixture(self.repo, self.kit, built, self.candidate, *kit_inventory._host())
        verifier_fixture(self.repo, self.kit)
        action_fixture(self.repo, self.kit)
        raw = reactor_fixture(self.repo, self.kit, built, raw, keep_modules=False)
        self.candidate = self.commit("track the release inputs")
        self.assertEqual(kit_source.acquire(self.repo, self.kit), self.candidate)
        self.inventory = self.kit / "inventory.json"
        self.inventory.unlink()
        inventory_digest = kit_inventory.write(self.kit, self.candidate)
        self.manifest.write_bytes(encode(dict(json.loads(raw), commit=self.candidate)))
        if installed:
            self.installed = self.root / "installed"
            built.rename(self.installed)
            # Do not let the caller's umask choose this installation policy.
            self.installed.chmod(0o755)
            for path in self.installed.rglob("*"):
                program = path.name in ("safevote", "SafeVoteDesk")
                path.chmod(0o755 if path.is_dir() or program else 0o644)
        else:
            shutil.rmtree(built)  # Independent review needs no builder working tree.
        self.sign_reviews(inventory_digest)

    def sign_reviews(self, inventory_digest):
        self.git("tag", "poll-1")
        digest = self.cli("create")
        self.configuration = self.root / "private-effective.cfg"
        self.configuration.write_bytes(b"private-fixture-setting=true\r\n")
        self.peer_manifest = self.root / "peer-manifest.json"
        report = json.loads(self.manifest.read_bytes())
        peer = "darwin-arm64" if report["platform"].startswith("linux-") else "linux-x64"
        self.peer_manifest.write_bytes(encode(dict(report, platform=peer, files={"web": report["files"]["web"]})))
        self.inputs = dict(peer_manifest_sha256=hashlib.sha256(self.peer_manifest.read_bytes()).hexdigest(),
                           tag="poll-1", definition="1" * 64, election="2" * 64,
                           inventory_sha256=inventory_digest,
                           manifest_sha256=hashlib.sha256(self.manifest.read_bytes()).hexdigest(),
                           configuration_sha256=hashlib.sha256(self.configuration.read_bytes()).hexdigest())
        self.baseline = self.root / "baseline.json"
        self.baseline.write_bytes(canonical(self.inputs))
        self.names = ["--baseline", self.baseline, "--configuration", self.configuration,
                      "--kit", self.kit, "--manifest", self.manifest, "--peer-manifest", self.peer_manifest, "--authority-identity", "alice",
                      "--reviewer-identity", "bob"]
        self.statement = self.cli("statement", *self.names).encode("ascii")
        self.assertEqual(self.statement, canonical(dict(
            format="safevote-change-review-v2", baseline=self.inputs, tag_object=self.candidate,
            base=self.base, candidate=self.candidate, request_sha256=digest,
            authority="alice", reviewer="bob")))
        self.options = []
        for role, name in (("authority", "alice"), ("reviewer", "bob")):
            key = self.root / name
            subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key],
                           env={"PATH": os.environ["PATH"]}, check=True)
            policy = self.root / (role + ".allowed")
            policy.write_text(name + " " + key.with_suffix(".pub").read_text())
            signature = self.root / (role + ".sig")
            self.sign(role, key, signature)
            self.options += [f"--{role}-allowed-signers", policy, f"--{role}-signature", signature]

    def sign(self, role, key, output):
        output.write_bytes(subprocess.check_output(
            ["ssh-keygen", "-q", "-Y", "sign", "-n", f"safevote-change-{role}-v1", "-f", key],
            input=self.statement, env={"PATH": os.environ["PATH"]}))

    def verify(self, error=None):
        return self.cli("verify-reviews", *self.names, *self.options, error=error)

    def inspect_installation(self, error=None, uid=None):
        return self.cli("verify-installed", *self.names, *self.options, "--installed", self.installed,
                        "--owner-uid", str(os.getuid() if uid is None else uid), error=error)

    def observation_fixture(self):
        self.review_fixture(installed=True)
        self.prepare_operator()

    def prepare_operator(self):
        self.observation = self.root / "observation.json"
        self.operator = self.root / "carol"
        self.policy = self.root / "operator.allowed"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", self.operator],
                       env={"PATH": os.environ["PATH"]}, check=True)
        self.policy.write_text('carol namespaces="safevote-installation-observation-v1" ' +
                               self.operator.with_suffix(".pub").read_text())
        self.challenge = "ab" * 32

    def observe(self, *, sign=False, action=None, error=None, raw=False, peer=None, **changes):
        params = dict(site="district-a", challenge=self.challenge, owner_uid=str(os.getuid()),
                      operator_identity="carol", operator_allowed_signers=self.policy,
                      observation=self.observation)
        if sign:
            params.update(installed=self.installed, operator_key=self.operator)
        if action == "issue-challenge":
            del params["challenge"]
        if action in ("issue-challenge", "retire-challenge", "recover-observation",
                      "check-activation", "check-release", "audit-release"):
            del params["observation"]
        params.update(changes)
        options = [arg for k, v in params.items() for arg in ("--" + k.replace("_", "-"), v)]
        return self.cli(action or ("attest-installed" if sign else "verify-observation"),
                        *self.names, *self.options, *options, error=error, raw=raw, peer=peer)

    def test_examiner_records_exactly_one_acceptance(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        issue = dict(action="issue-challenge", challenge_store=store)
        accept = dict(action="accept-observation", challenge_store=store)
        self.challenge = self.observe(**issue)
        self.assertRegex(self.challenge, "^[0-9a-f]{64}$")
        self.assertNotEqual(self.challenge, self.observe(**issue))
        accepted = store / (self.challenge + ".accepted")
        # A valid signature for another site cannot use this challenge.
        self.observe(sign=True, site="district-b")
        self.observe(**accept, site="district-b", error="does not match the issued")
        self.observation.unlink()
        digest = self.observe(sign=True)
        original = self.policy.read_bytes()
        self.policy.write_bytes(original + b"\n")
        self.observe(**accept, error="does not match the issued")
        self.policy.write_bytes(original)
        raw = self.observation.read_bytes()
        self.observation.write_bytes(raw + b" ")
        self.observe(**accept, error="unexpected installation observation")
        self.assertFalse(accepted.exists())
        self.observation.write_bytes(raw)
        with ThreadPoolExecutor(max_workers=2) as pool:
            results = list(pool.map(lambda _: self.observe(**accept, raw=True), range(2)))
        winner, loser = sorted(results, key=lambda r: r.returncode)
        self.assertEqual((winner.returncode, winner.stdout.strip()), (0, digest))
        self.assertNotEqual(loser.returncode, 0)
        self.assertIn("already recorded", loser.stderr)
        self.assertEqual(accepted.read_bytes(), raw)
        self.assertEqual(self.observe(), digest)  # Historical replay remains read-only.
        self.observe(**accept, error="already recorded")
        retire = dict(action="retire-challenge", challenge_store=store)
        self.observe(**retire, error="already recorded")
        self.assertEqual(accepted.read_bytes(), raw)
        accepted.write_bytes(b"")  # Interrupted write leaves the reservation occupied.
        self.observe(**accept, error="interrupted")
        self.observe(**retire, error="interrupted")
        self.assertEqual(accepted.read_bytes(), b"")

    def test_examiner_retires_only_the_original_challenge(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        issue = dict(action="issue-challenge", challenge_store=store)
        retire = dict(action="retire-challenge", challenge_store=store)
        accept = dict(action="accept-observation", challenge_store=store)
        recover = dict(action="recover-observation", challenge_store=store)
        self.observe(**retire, error="expected a regular file")
        self.challenge = self.observe(**issue)
        issued = store / (self.challenge + ".issued")
        decision = store / (self.challenge + ".accepted")
        delayed = self.observe(sign=True)
        original = self.policy.read_bytes()
        self.policy.write_bytes(original + b"# changed policy\n")
        self.observe(**retire, error="does not match the issued")
        self.policy.write_bytes(original)
        self.observe(**retire, site="district-b", error="does not match the issued")
        self.observe(**retire, reviewer_signature=self.root / "authority.sig", error="failed to verify")
        self.observe(**retire, observation=self.observation, error="unrecognized arguments")
        self.assertFalse(decision.exists())

        self.assertEqual(self.observe(**retire), "retired " + self.challenge)
        marker = canonical(dict(format="safevote-retired-challenge-v1", challenge=self.challenge,
                                issued_sha256=hashlib.sha256(issued.read_bytes()).hexdigest()))
        self.assertEqual(decision.read_bytes(), marker)
        self.assertEqual(self.observe(), delayed)  # Valid signature, no longer acceptable.
        self.observe(**accept, error="already recorded")
        self.observe(**retire, error="already recorded")
        self.observe(**recover, error="retired without acceptance")
        self.assertEqual(decision.read_bytes(), marker)

        self.challenge = self.observe(**issue)
        self.observe(**accept, error="unexpected installation observation")
        self.observation.unlink()
        replacement = self.observe(sign=True)
        self.assertEqual(self.observe(**accept), replacement)
        self.assertEqual(decision.read_bytes(), marker)

    def test_examiner_retirement_and_acceptance_share_one_slot(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        decision = store / (self.challenge + ".accepted")
        recover = dict(action="recover-observation", challenge_store=store)
        issued = store / (self.challenge + ".issued")
        request = issued.read_bytes()
        actions = ("accept-observation", "retire-challenge")
        first, second = socket.socketpair()
        with first, second, ThreadPoolExecutor(max_workers=2) as pool:
            accepted, retired = pool.map(
                lambda action, peer: self.observe(action=action, challenge_store=store, raw=True, peer=peer),
                actions, (first, second),
            )
        for result in (accepted, retired):
            self.assertIn("both examiners ready", result.stderr)
        winner, loser = sorted((accepted, retired), key=lambda r: r.returncode)
        self.assertEqual(winner.returncode, 0, winner.stderr)
        self.assertNotEqual(loser.returncode, 0)
        self.assertEqual(loser.stdout, "")
        self.assertIn("already recorded", loser.stderr)
        if winner is accepted:
            self.assertEqual(winner.stdout.strip(), digest)
            expected = self.observation.read_bytes()
        else:
            self.assertEqual(winner.stdout.strip(), "retired " + self.challenge)
            expected = canonical(dict(format="safevote-retired-challenge-v1", challenge=self.challenge,
                                      issued_sha256=hashlib.sha256(request).hexdigest()))
        self.assertEqual(decision.read_bytes(), expected)

        # Both writers have exited. Fresh invocations must see exactly one
        # immutable outcome, including after the transport copy disappears.
        for action in actions:
            self.observe(action=action, challenge_store=store, error="already recorded")
        self.observation.unlink()
        if winner is accepted:
            self.assertEqual(self.observe(**recover), digest)
        else:
            self.observe(**recover, error="retired without acceptance")
        self.assertEqual({p: p.read_bytes() for p in store.iterdir()}, {issued: request, decision: expected})

    def test_examiner_recovers_only_the_complete_accepted_reply(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        accept = dict(action="accept-observation", challenge_store=store)
        recover = dict(action="recover-observation", challenge_store=store)
        accepted = store / (self.challenge + ".accepted")
        issued = store / (self.challenge + ".issued")
        digest = self.observe(sign=True)
        self.observe(**recover, error="no saved examiner reply")
        self.assertFalse(accepted.exists())
        self.observe(**accept)  # Lose the examiner's output, then remove the transport copy.
        self.observation.unlink()

        def records():
            return {p.name: (p.stat().st_ino, p.stat().st_mtime_ns, p.read_bytes())
                    for p in store.iterdir()}

        before = records()
        self.assertEqual(self.observe(**recover), digest)
        self.assertEqual(self.observe(**recover), digest)
        self.assertEqual(before, records())
        self.observe(**recover, observation=accepted, error="unrecognized arguments")
        self.observe(**recover, site="district-b", error="does not match the issued")
        request = issued.read_bytes()
        issued.write_bytes(request + b" ")
        self.observe(**recover, error="does not match the issued")
        issued.write_bytes(request)
        record = accepted.read_bytes()
        alias = self.root / "alias"
        os.link(accepted, alias)
        self.observe(**recover, error="complete private examiner reply")
        alias.unlink()
        # Keep a canonical record, but sign a different claim.
        item = json.loads(record)
        self.observe(sign=True, site="district-b")
        item["signature"] = json.loads(self.observation.read_bytes())["signature"]
        self.observation.write_bytes(record)
        for damaged in (b"", record[:20], canonical(item)):
            accepted.write_bytes(damaged)
            refused = self.observe(**recover, raw=True)
            self.assertNotEqual(refused.returncode, 0)
            self.assertEqual(refused.stdout, "")
            self.observe(**accept, error="already recorded")
            self.assertEqual(accepted.read_bytes(), damaged)

    def build_evidence(self, side, *, key=None, manifest=None, digest=None, source=None, omit_module=False):
        # Signed messages supplied by disposable builder roles. Real builds
        # and build-tree validation are covered by test_kit_attest.
        identity = side + "@example.org"
        if key is None:
            key = self.root / side
            if not key.exists():
                subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", key],
                               env={"PATH": os.environ["PATH"]}, check=True)
        policy = self.root / (side + ".allowed")
        policy.write_text(identity + " " + key.with_suffix(".pub").read_text())
        attestation = self.root / (side + ".json")
        if source is not None:
            kit_attest.attest(self.kit, source / "build/manifest.json",
                              self.inputs["inventory_sha256"], identity, key, attestation)
            key.unlink()
        else:
            inputs = kit_attest.kit_verifier.inputs(self.repo, self.kit, json.loads(manifest or self.manifest.read_bytes()))
            if omit_module:
                del inputs["linkedSources"]["Main.lean"]
            statement = kit_attest._statement(digest or self.inputs["inventory_sha256"], identity,
                                              manifest or self.manifest.read_bytes(), inputs)
            signature = kit_attest._ssh("sign", canonical(statement), "-f", key).decode("ascii")
            attestation.write_bytes(canonical(dict(statement, signature=signature)))
        return {side + "_identity": identity, side + "_allowed_signers": policy,
                side + "_attestation": attestation}

    def test_release_requires_builders_of_the_accepted_installation(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        self.assertEqual(self.observe(action="accept-observation", challenge_store=store), digest)
        check = dict(action="check-release", challenge_store=store, installed=self.installed,
                     accepted_sha256=digest, **self.build_evidence("first"), **self.build_evidence("second"))
        report = json.loads(self.observe(**check))
        self.assertEqual(report["format"], "safevote-release-check-v1")
        self.assertEqual(report["inventory_sha256"], self.inputs["inventory_sha256"])
        self.assertEqual(report["installation"], json.loads(self.inspect_installation()))
        self.assertEqual(report["observation_sha256"], digest)
        self.assertEqual([b["identity"] for b in report["builders"]],
                         ["first@example.org", "second@example.org"])
        self.assertEqual(len({b["key_sha256"] for b in report["builders"]}), 2)
        self.observe(**dict(check, accepted_sha256="0" * 64), error="accepted observation digest mismatch")
        self.observe(**dict(check, first_identity="alice"), error="distinct builder")
        self.observe(**dict(check, first_allowed_signers=self.policy), error="separate builder policies")
        self.observe(**dict(check, first_attestation=check["second_attestation"]),
                     error="unexpected attestation")
        self.observe(**{k: v for k, v in check.items() if k != "second_attestation"},
                     error="--second-attestation")
        # Two authorized builders can sign the same replacement public module
        # and matching edges. Only the independently reviewed baseline excludes it.
        changed = json.loads(self.manifest.read_bytes())
        changed["reactors"]["format2"]["sha256"] = "e" * 64
        for side in ("first", "second"):
            self.build_evidence(side, manifest=encode(changed))
        self.observe(**check, error="verifier inputs differ")
        for side in ("first", "second"):
            self.build_evidence(side, omit_module=True)
        self.observe(**check, error="verifier inputs differ")
        self.build_evidence("second")
        self.build_evidence("first", digest="0" * 64)
        self.observe(**check, error="unexpected attestation")
        for key in ("alice", "bob", "carol"):
            self.build_evidence("first", key=self.root / key)
            self.observe(**check, error="another release role used the same key")
        self.build_evidence("first", key=self.root / "second")
        self.observe(**check, error="two builders signed with the same key")
        changed = self.manifest.read_bytes() + b" "
        self.build_evidence("first", manifest=changed)
        self.observe(**check, error="build manifests differ")
        self.build_evidence("second", manifest=changed)
        self.observe(**check, error="builders signed a different release manifest")
        self.build_evidence("first")
        self.build_evidence("second")
        (self.installed / ".lake/build/bin/safevote").write_bytes(b"drift")
        self.observe(**check, error="installed artifact SHA-256 mismatch")

    def audit_after_removal(self, check, report):
        # Use the exact check-release stdout, including its final newline.
        archived = dict(check, action="audit-release",
                        report_sha256=hashlib.sha256(report.encode("ascii")).hexdigest())
        del archived["installed"]
        shutil.rmtree(self.installed)
        result = json.loads(self.observe(**archived))
        self.assertEqual(result, dict(format="safevote-release-audit-v1", site="district-a",
                                      report_sha256=archived["report_sha256"], installation_inspected=False))
        return archived

    def test_release_audit_reconstructs_the_original_five_roles_without_installation(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        self.assertEqual(self.observe(action="accept-observation", challenge_store=store), digest)
        check = dict(action="check-release", challenge_store=store, installed=self.installed,
                     accepted_sha256=digest, **self.build_evidence("first"), **self.build_evidence("second"))
        original = self.observe(**check, raw=True)
        self.assertEqual(original.returncode, 0, original.stderr)
        self.observation.unlink()
        audit = self.audit_after_removal(check, original.stdout)
        self.observe(**audit, installed=self.installed, error="unrecognized arguments")
        self.observe(**{k: v for k, v in audit.items() if k != "report_sha256"}, error="--report-sha256")
        self.observe(**{k: v for k, v in audit.items() if k != "second_attestation"}, error="--second-attestation")
        self.observe(**dict(audit, accepted_sha256="0" * 64), error="accepted observation digest mismatch")
        self.observe(**dict(audit, first_attestation=audit["second_attestation"]), error="unexpected attestation")

        # A new, valid signature under a new policy for the same builder and
        # manifest passes today's signature checks but changes the historical report.
        (self.root / "first").unlink()
        (self.root / "first.pub").unlink()
        self.build_evidence("first")
        self.observe(**audit, error="historical release report digest mismatch")

    def rehearse_release(self):
        self.rehearse_activation(second=Path(os.environ["REHEARSAL_SECOND_SOURCE"]))

    def rehearse_activation(self, second=None):
        # Explicitly selected after the offline rebuild. The ordinary kit suite
        # needs no retained kit or compiler. Keep the test tag in a local clone.
        self.addCleanup(os.umask, os.umask(0o077))
        subprocess.run(["git", "-c", "advice.detachedHead=false", "clone", "--quiet",
                        "--no-tags", "--depth=2", Path.cwd().as_uri(), self.repo], check=True)
        self.base = self.git("rev-parse", "HEAD^")
        self.candidate = self.git("rev-parse", "HEAD")
        self.kit = Path(os.environ["REHEARSAL_KIT"]).absolute()
        built = Path(os.environ["REHEARSAL_SOURCE"])
        self.manifest = self.root / "manifest.json"
        self.manifest.write_bytes(Path(os.environ["REHEARSAL_MANIFEST"]).read_bytes())
        self.sign_reviews(os.environ["REHEARSAL_DIGEST"])
        self.prepare_operator()

        # The CLI checked the complete reference manifest against the pinned
        # kit before signing. Only now use its paths to copy the offline build.
        self.installed = self.root / "installed"
        files = json.loads(self.manifest.read_bytes())["files"]
        for group in files.values():
            for name in group:
                target = self.installed / name
                target.parent.mkdir(parents=True, exist_ok=True)
                shutil.copy(built / name, target, follow_symlinks=False)

        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        self.assertEqual(self.observe(action="accept-observation", challenge_store=store), digest)
        self.observation.unlink()
        self.operator.unlink()
        check = dict(action="check-activation", challenge_store=store, installed=self.installed,
                     accepted_sha256=digest)
        report = json.loads(self.observe(**check))
        self.assertEqual(report["format"], "safevote-activation-check-v1")
        self.assertEqual(report["observation_sha256"], digest)
        self.assertEqual(report["installation"]["manifest_sha256"], self.inputs["manifest_sha256"])
        count = sum(map(len, files.values()))
        self.assertEqual(report["installation"]["files"], count)

        if second is not None:
            self.assertFalse(built.samefile(second))
            check.update(action="check-release", **self.build_evidence("first", source=built),
                         **self.build_evidence("second", source=second))
            response = self.observe(**check, raw=True)
            self.assertEqual(response.returncode, 0, response.stderr)
            release = json.loads(response.stdout)
            self.assertEqual(release["format"], "safevote-release-check-v1")
            self.assertEqual(release["installation"], report["installation"])
            self.assertEqual(len(release["builders"]), 2)
            print("Both builder attestations matched the reviewed installation.")

        # Change a copy only. A valid, already accepted observation must not
        # authorize a different page, even when its path and owner still match.
        page = "build/web/remote/offline.html"
        with (self.installed / page).open("ab") as out:
            out.write(b"\n")
        self.observe(**check, error="installed artifact SHA-256 mismatch: " + page)
        print(f"Activation rehearsal checked {count} files at {self.candidate} and refused a changed page.")
        if second is not None:
            self.audit_after_removal(check, response.stdout)
            print("Historical release evidence matched after removal of the stopped installation.")

    def test_activation_rechecks_the_stopped_installation_and_saved_acceptance(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        check = dict(action="check-activation", challenge_store=store, installed=self.installed,
                     accepted_sha256=digest)
        # Possessing a real operator signature and its digest is insufficient.
        self.observe(**check, error="no saved examiner reply")
        self.observe(**check, observation=self.observation, error="unrecognized arguments")
        self.assertEqual(self.observe(action="accept-observation", challenge_store=store), digest)
        self.observation.unlink()
        self.operator.unlink()
        before = {p.name: (p.stat().st_ino, p.stat().st_mtime_ns, p.read_bytes()) for p in store.iterdir()}
        expected = dict(format="safevote-activation-check-v1", site="district-a",
                        observation_sha256=digest, installation=json.loads(self.inspect_installation()))
        self.assertEqual(json.loads(self.observe(**check)), expected)
        self.observe(**dict(check, accepted_sha256="0" * 64), error="accepted observation digest mismatch")
        self.observe(**check, site="district-b", error="does not match the issued")
        policy = self.policy.read_bytes()
        self.policy.write_bytes(policy + b"\n")
        self.observe(**check, error="does not match the issued")
        self.policy.write_bytes(policy)
        # Historical recovery remains possible after the current files drift.
        binary = self.installed / ".lake/build/bin/safevote"
        original = binary.read_bytes()
        binary.write_bytes(original + b"x")
        self.assertEqual(self.observe(action="recover-observation", challenge_store=store), digest)
        self.observe(**check, error="installed artifact SHA-256 mismatch")
        binary.write_bytes(original)
        binary.chmod(0o777)
        self.observe(**check, error="permissions")
        binary.chmod(0o755)
        configuration = self.configuration.read_bytes()
        self.configuration.write_bytes(configuration + b"\n")
        self.observe(**check, error="effective configuration digest mismatch")
        self.configuration.write_bytes(configuration)
        self.assertEqual(json.loads(self.observe(**check)), expected)
        (self.root / "reviewer.sig").unlink()
        self.observe(**check, error="invalid approval file")
        self.assertEqual(before, {p.name: (p.stat().st_ino, p.stat().st_mtime_ns, p.read_bytes())
                                  for p in store.iterdir()})

    def test_activation_refuses_retired_or_substituted_evidence(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        issue = dict(action="issue-challenge", challenge_store=store)
        check = dict(action="check-activation", challenge_store=store, installed=self.installed)
        self.challenge = self.observe(**issue)
        first = self.observe(sign=True)
        old_signature = json.loads(self.observation.read_bytes())["signature"]
        self.observe(action="accept-observation", challenge_store=store)
        self.observation.unlink()
        self.challenge = self.observe(**issue)
        second = self.observe(sign=True)
        self.observe(action="accept-observation", challenge_store=store)
        self.assertNotEqual(first, second)
        # A fresh, correctly signed acceptance for exactly the same baseline
        # must not satisfy the previous independent pin.
        self.observe(**check, accepted_sha256=first, error="accepted observation digest mismatch")
        self.assertEqual(json.loads(self.observe(**check, accepted_sha256=second))["observation_sha256"],
                         second)
        # Even if the pin is supplied for the altered file, an operator's
        # signature from a different challenge cannot authenticate this reply.
        accepted = store / (self.challenge + ".accepted")
        wrong = canonical(dict(json.loads(accepted.read_bytes()), signature=old_signature))
        accepted.write_bytes(wrong)
        self.observe(**check, accepted_sha256=hashlib.sha256(wrong).hexdigest(),
                     error="OpenSSH signature failed to verify")
        self.challenge = self.observe(**issue)
        self.observe(action="retire-challenge", challenge_store=store)
        self.observe(**check, accepted_sha256=second, error="retired without acceptance")

    def test_examiner_uses_one_operator_policy_snapshot(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.challenge = self.observe(action="issue-challenge", challenge_store=store)
        digest = self.observe(sign=True)
        original = self.policy.read_bytes()
        # Rotate the operator policy exactly when OpenSSH starts checking it.
        build = SCRIPT.parents[1] / "build"
        build.mkdir(exist_ok=True)
        tools = tempfile.TemporaryDirectory(dir=build)  # TMPDIR may be mounted noexec.
        self.addCleanup(tools.cleanup)
        shim = Path(tools.name) / "ssh-keygen"
        shim.write_text('#!/bin/sh\n'
                        'if [ "$3" = verify ] && [ "$5" = safevote-installation-observation-v1 ]; then\n'
                        '  echo "# rotated" > "$ROTATE_POLICY"\n'
                        'fi\nexec "$REAL_KEYGEN" "$@"\n')
        shim.chmod(0o700)
        env = dict(REAL_KEYGEN=shutil.which("ssh-keygen"), ROTATE_POLICY=str(self.policy),
                   PATH=str(shim.parent) + os.pathsep + os.environ["PATH"])
        for action in ("accept-observation", "recover-observation"):
            self.policy.write_bytes(original)
            with patch.dict(os.environ, env):
                self.assertEqual(self.observe(action=action, challenge_store=store), digest)
            self.assertEqual(self.policy.read_bytes(), b"# rotated\n")
            self.observe(action="recover-observation", challenge_store=store,
                         error="does not match the issued")

    def test_examiner_requires_private_external_store_and_prior_issuance(self):
        self.observation_fixture()
        store = self.root / "challenges"
        store.mkdir(mode=0o700)
        self.observe(sign=True)
        self.observe(action="accept-observation", challenge_store=store, error="expected a regular file")
        self.assertFalse(list(store.iterdir()))
        alias = self.root / "alias"
        alias.symlink_to(store)
        store.chmod(0o755)
        internal = self.repo / "challenges"
        internal.mkdir(mode=0o700)
        for directory in (store, alias, internal):
            self.observe(action="issue-challenge", challenge_store=directory, error="private examiner")

    def test_independent_installation_observation(self):
        self.observation_fixture()
        report = json.loads(self.inspect_installation())
        digest = self.observe(sign=True)
        raw = self.observation.read_bytes()
        self.assertEqual(digest, hashlib.sha256(raw).hexdigest())
        observation = json.loads(raw)
        self.assertEqual(raw, canonical(observation))
        self.assertEqual(observation["installation"], report)
        self.assertEqual(observation["configuration_sha256"], self.inputs["configuration_sha256"])
        self.assertNotIn(b"private-fixture-setting", raw)
        self.assertNotIn(str(self.root).encode(), raw)
        self.observe(sign=True, error="existing signature output")
        self.assertEqual(raw, self.observation.read_bytes())

        # An examiner has neither the stopped tree nor any private signing key.
        clone = self.root / "examiner"
        self.git("clone", "-q", "--no-local", ".", str(clone))
        self.repo = clone
        self.git("checkout", "-q", "--detach", self.base)
        shutil.rmtree(self.installed)
        for name in ("alice", "bob", "carol"):
            (self.root / name).unlink()
        self.assertEqual(self.observe(), digest)
        for change in (dict(site="district-b"), dict(challenge="11" * 32),
                       dict(owner_uid=str(os.getuid() + 1)), dict(operator_identity="dave")):
            self.observe(error="unexpected installation observation", **change)
        self.observation.write_bytes(raw + b" ")
        self.observe(error="unexpected installation observation")
        self.observation.write_bytes(canonical(dict(observation, site="district-b")))
        self.observe(site="district-b", error="failed to verify")
        self.observation.write_bytes(raw)
        self.configuration.write_bytes(b"private-fixture-setting=false")
        self.observe(error="configuration digest mismatch")

    def test_observation_requires_inspection_and_separate_operator(self):
        self.observation_fixture()
        self.observe(sign=True, operator_identity="bob", error="distinct operator identity")
        self.observe(sign=True, operator_allowed_signers=self.root / "authority.allowed",
                     error="separate operator policy")
        self.observe(sign=True, challenge="A" * 64, error="site label")
        self.observe(sign=True, observation=self.installed / "extra", error="outside")
        self.observe(sign=True, operator_key=self.root / "bob", error="failed to verify")
        policy = self.policy.read_bytes()
        for name in ("alice", "bob"):
            self.policy.write_text("carol " + (self.root / (name + ".pub")).read_text())
            self.observe(sign=True, operator_key=self.root / name, error="same key")
        self.policy.write_bytes(policy)
        self.assertFalse(self.observation.exists())
        config = self.configuration.read_bytes()
        self.configuration.write_bytes(config + b"changed")
        self.observe(sign=True, error="configuration digest mismatch")
        self.configuration.write_bytes(config)
        binary = self.installed / ".lake/build/bin/safevote"
        binary.write_bytes(b"substitute")
        self.observe(sign=True, error="installed artifact SHA-256 mismatch")
        self.assertFalse(self.observation.exists())

    def test_observation_pins_actual_review_keys(self):
        self.observation_fixture()
        self.observe(sign=True)
        # The offline checker must enforce distinct keys even for an observation
        # signed outside the tool by an authorized alias of one reviewer.
        raw = self.observation.read_bytes()
        claim = json.loads(raw)
        del claim["signature"]
        signature = subprocess.check_output(
            ["ssh-keygen", "-q", "-Y", "sign", "-n", "safevote-installation-observation-v1",
             "-f", self.root / "bob"], input=canonical(claim), env={"PATH": os.environ["PATH"]})
        self.observation.write_bytes(canonical(dict(claim, signature=signature.decode("ascii"))))
        policy = self.policy.read_bytes()
        self.policy.write_text("carol " + (self.root / "bob.pub").read_text())
        self.observe(error="same key")
        self.observation.write_bytes(raw)
        self.policy.write_bytes(policy)

        # The policy now permits a different key under the same reviewer name.
        # Both reviews still validate, but they belong to another approval.
        replacement = self.root / "replacement"
        subprocess.run(["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-f", replacement],
                       env={"PATH": os.environ["PATH"]}, check=True)
        (self.root / "reviewer.allowed").write_text("bob " + replacement.with_suffix(".pub").read_text())
        self.sign("reviewer", replacement, self.root / "reviewer.sig")
        self.assertEqual(self.verify(), hashlib.sha256(self.statement).hexdigest())
        self.observe(error="unexpected installation observation")

    def test_installed_files_after_review(self):
        self.review_fixture(installed=True)
        self.assertEqual(json.loads(self.inspect_installation()), dict(
            format="safevote-installed-2", policy="safevote-posix-1", owner_uid=os.getuid(),
            manifest_sha256=self.inputs["manifest_sha256"],
            statement_sha256=hashlib.sha256(self.statement).hexdigest(),
            files=sum(len(part) for part in json.loads(self.manifest.read_bytes())["files"].values())))
        for group in json.loads(self.manifest.read_bytes())["files"].values():
            path = self.installed / next(iter(group))
            original = path.read_bytes()
            path.write_bytes(original + b"changed")
            self.inspect_installation("installed artifact SHA-256 mismatch")
            path.write_bytes(original)
        binary = self.installed / ".lake/build/bin/safevote"
        binary.unlink()
        self.inspect_installation("missing installed artifact")
        # Checking the proposal alone does not claim the files are installed.
        self.assertEqual(self.verify(), hashlib.sha256(self.statement).hexdigest())
        (self.root / "reviewer.sig").unlink()
        self.inspect_installation("invalid approval file")

    def test_installed_posix_policy(self):
        self.review_fixture(installed=True)
        binary = self.installed / ".lake/build/bin/safevote"
        web = self.installed / "build/web"
        page = web / "remote/offline.html"
        library = self.installed / next(iter(json.loads(self.manifest.read_bytes())["files"]["native"]))
        library.chmod(0o755)  # The real kit can include both 0644 and 0755 libraries.
        binary.chmod(0o500)
        web.chmod(0o700)
        self.inspect_installation()
        self.inspect_installation("unexpected installed owner", uid=os.getuid() + 1)
        for uid in ("-1", "root", "000", "4294967295"):
            self.inspect_installation("decimal POSIX owner UID", uid=uid)
        cases = [
            (self.installed, 0o775, "unsafe installed permissions"),
            (web, 0o757, "unsafe installed permissions"),
            (web, 0o600, "missing owner execute"),
            (web, 0o1755, "unsafe installed permissions"),
            (binary, 0o644, "missing owner execute"),
            (binary, 0o4755, "unsafe installed permissions"),
            (library, 0o664, "unsafe installed permissions"),
            (page, 0o646, "unsafe installed permissions"),
            (page, 0o2444, "unsafe installed permissions"),
            (page, 0o200, "unsafe installed permissions"),
            (page, 0o645, "unexpected executable data"),
        ]
        desk = self.installed / "build/SafeVote Desk.app/Contents"
        if desk.exists():
            cases.extend([(desk / "MacOS/SafeVoteDesk", 0o644, "missing owner execute"),
                          (desk / "Info.plist", 0o755, "unexpected executable data")])
        for path, mode, error in cases:
            with self.subTest(path=path, mode=oct(mode)):
                original = path.stat().st_mode & 0o777
                path.chmod(mode)
                try:
                    self.inspect_installation(error)
                finally:
                    path.chmod(original)
        self.inspect_installation()

    def test_installed_tree_must_be_exact(self):
        self.review_fixture(installed=True)
        extra = self.installed / "build/unlisted"
        extra.touch()
        self.inspect_installation("unexpected installed path")
        extra.unlink()
        extra.mkdir()
        self.inspect_installation("unexpected installed path")
        extra.rmdir()
        binary = self.installed / ".lake/build/bin/safevote"
        target = self.root / "outside"
        binary.rename(target)
        binary.symlink_to(target)
        self.inspect_installation("regular artifact")
        binary.unlink()
        os.link(target, binary)
        self.inspect_installation("regular artifact")
        target.unlink()
        for path in (self.installed / "build/web", self.installed / ".lake", self.installed):
            path.rename(target)
            path.symlink_to(target, target_is_directory=True)
            self.inspect_installation("real installation directory")
            path.unlink()
            target.rename(path)

    def test_review_binds_proposal(self):
        self.review_fixture()
        self.assertEqual(self.verify(), hashlib.sha256(self.statement).hexdigest())
        for field in self.inputs.keys() - {"tag"}:
            with self.subTest(field=field):
                self.baseline.write_bytes(canonical({**self.inputs, field: "a" * 64}))
                self.verify("digest mismatch" if field.endswith("_sha256") else "failed to verify")
        self.baseline.write_bytes(canonical(self.inputs))
        self.git("tag", "-f", "poll-1", self.base)
        self.verify("does not identify")
        # Even a new annotation naming the same candidate changes the proposal.
        self.git("tag", "-fa", "poll-1", "-m", "different tag")
        self.verify("failed to verify")
        self.git("tag", "-f", "poll-1")
        self.details.write_bytes(canonical(dict(DETAILS, tests=["different tests"])))
        self.verify("stale")
        self.record.unlink()
        self.cli("create")
        self.verify("failed to verify")
        (self.repo / "binary").write_bytes(b"new release")
        self.candidate = self.commit("new diff")
        self.git("tag", "-f", "poll-1")
        self.record.unlink()
        self.cli("create")
        self.verify("release evidence does not identify the candidate")

    def refuse_evidence(self, error):
        self.cli("statement", *self.names, error=error)
        self.verify(error)

    def test_review_checks_inventory_and_source(self):
        self.review_fixture()
        original = self.inventory.read_bytes()
        self.inventory.write_bytes(original + b" ")
        self.refuse_evidence("inventory digest mismatch")
        self.inventory.write_bytes(original)
        raw = self.kit / "source/commit.raw"
        raw.write_bytes(raw.read_bytes() + b"changed")
        self.refuse_evidence("Kit contents")
        # A matching inventory digest cannot attest a false Git object.
        self.inventory.unlink()
        digest = kit_inventory.write(self.kit, self.candidate)
        self.baseline.write_bytes(canonical(dict(self.inputs, inventory_sha256=digest)))
        self.refuse_evidence("commit object mismatch")
        self.inventory.unlink()
        self.refuse_evidence("error:")

    def test_review_checks_manifest_and_changed_hashes(self):
        self.review_fixture()
        report = json.loads(self.manifest.read_bytes())
        report["files"]["verifier"][".lake/build/bin/safevote"] = "b" * 64
        self.manifest.write_bytes(encode(report))
        self.refuse_evidence("manifest digest mismatch")
        # Even a new valid manifest with a corresponding new baseline needs
        # two fresh reviews. A missing part or wrong commit fails sooner.
        for change, reason in (({}, "failed to verify"), ({"commit": self.base}, "canonical"),
                               ({"files": {}}, "release parts")):
            raw = encode({**report, **change})
            self.manifest.write_bytes(raw)
            self.baseline.write_bytes(canonical(dict(
                self.inputs, manifest_sha256=hashlib.sha256(raw).hexdigest())))
            if change:
                self.refuse_evidence(reason)
            else:
                self.cli("statement", *self.names)
                self.verify(reason)

    def test_web_comparison_precedes_review(self):
        self.review_fixture()
        original = json.loads(self.peer_manifest.read_bytes())
        files = original["files"]["web"]
        name = next(iter(files))
        for changed in (
            dict(original, commit=self.base),
            dict(original, platform=json.loads(self.manifest.read_bytes())["platform"]),
            dict(original, files={"web": {k: v for k, v in files.items() if k != name}}),
            dict(original, files={"web": dict(files, **{name: "f" * 64})}),
        ):
            raw = encode(changed)
            self.peer_manifest.write_bytes(raw)
            self.baseline.write_bytes(canonical(dict(
                self.inputs, peer_manifest_sha256=hashlib.sha256(raw).hexdigest())))
            self.refuse_evidence("peer build differs")

    def test_review_external_evidence(self):
        self.review_fixture()
        self.options[1] = self.inventory
        self.verify("outside")
        self.options[1] = self.root / "authority.allowed"
        for file, reason in ((self.inventory, "inventory"), (self.manifest, "manifest")):
            saved = file.with_suffix(".original")
            file.rename(saved)
            file.symlink_to(saved)
            self.refuse_evidence("invalid release " + reason)
            file.unlink()
            saved.rename(file)
        self.manifest.unlink()
        self.refuse_evidence("invalid release manifest")

    def test_effective_configuration(self):
        self.review_fixture()
        original = self.configuration.read_bytes()
        # Even a newline conversion changes the independently held commitment.
        changed = original.replace(b"\r\n", b"\n")
        self.configuration.write_bytes(changed)
        self.cli("statement", *self.names, error="configuration digest mismatch")
        self.verify("configuration digest mismatch")
        # Updating both inputs cannot give the old signatures new meaning.
        self.baseline.write_bytes(canonical(dict(
            self.inputs, configuration_sha256=hashlib.sha256(changed).hexdigest())))
        self.verify("failed to verify")
        self.configuration.unlink()
        self.verify("invalid effective configuration")
        self.cli("statement", *self.names, error="invalid effective configuration")
        for data in (b"", b"x" * (1024 * 1024 + 1)):
            self.configuration.write_bytes(data)
            self.baseline.write_bytes(canonical(dict(
                self.inputs, configuration_sha256=hashlib.sha256(data).hexdigest())))
            self.cli("statement", *self.names, error="invalid effective configuration")
        self.configuration.unlink()
        self.baseline.write_bytes(canonical(self.inputs))
        inside = self.repo / "private-effective.cfg"
        inside.write_bytes(original)
        self.configuration.symlink_to(inside)
        self.verify("invalid effective configuration")
        self.configuration.unlink()
        os.link(inside, self.configuration)
        self.verify("invalid effective configuration")
        self.configuration.unlink()
        self.names[3] = inside
        self.verify("invalid effective configuration")
        self.names[3] = self.root
        self.verify("invalid effective configuration")

    def test_exact_configuration_limit(self):
        self.review_fixture()
        data = b"\x00\xff" * (512 * 1024)
        self.configuration.write_bytes(data)
        self.inputs["configuration_sha256"] = hashlib.sha256(data).hexdigest()
        self.baseline.write_bytes(canonical(self.inputs))
        self.statement = self.cli("statement", *self.names).encode("ascii")
        self.assertEqual(json.loads(self.statement)["baseline"], self.inputs)
        for role, name in (("authority", "alice"), ("reviewer", "bob")):
            self.sign(role, self.root / name, self.root / (role + ".sig"))
        self.assertEqual(self.verify(), hashlib.sha256(self.statement).hexdigest())

    def test_review_role_and_key_separation(self):
        self.review_fixture()
        sig = self.root / "reviewer.sig"
        sig.unlink()
        self.verify("invalid approval file")
        self.sign("authority", self.root / "bob", sig)
        self.verify("failed to verify")
        self.sign("reviewer", self.root / "bob", sig)
        self.names[-1] = "alice"
        self.verify("distinct review identities")
        self.names[-1] = "bob"
        policy = self.root / "reviewer.allowed"
        policy.unlink()
        os.link(self.root / "authority.allowed", policy)
        self.verify("separate review policies")
        policy.unlink()
        policy.write_text("bob " + (self.root / "alice.pub").read_text())
        self.verify("failed to verify")
        self.sign("reviewer", self.root / "alice", sig)
        self.verify("same key")

    def test_review_refuses_untrusted_inputs(self):
        self.review_fixture()
        for malformed in (dict(self.inputs, extra="ignored"), dict(self.inputs, definition="A" * 64),
                          dict(self.inputs, tag="poll-1^{}"), dict(self.inputs, election=None)):
            self.baseline.write_bytes(canonical(malformed))
            self.cli("statement", *self.names, error="error:")
        self.baseline.write_bytes(canonical(self.inputs))
        policy = self.root / "authority.allowed"
        other = self.repo / "candidate.policy"
        policy.rename(other)
        self.options[1] = other
        self.verify("outside")

    def test_bad_details(self):
        self.fixture()
        for data in (b"{}", b'{"risk":"a","risk":"b"}', canonical(dict(DETAILS, risk=" ")),
                     canonical(dict(DETAILS, tests=[])), canonical(dict(DETAILS, requirements="one")),
                     canonical(dict(DETAILS, recovery=None)), canonical(dict(DETAILS, extra=True)),
                     b" " * 65537):
            with self.subTest(details=data[:30]):
                self.details.write_bytes(data)
                self.cli("create", error="error:")
                self.assertFalse(self.record.exists())

    def test_dirty_or_existing_output(self):
        self.fixture()
        self.git("config", "status.showUntrackedFiles", "no")
        extra = self.repo / "untracked"
        extra.touch()
        self.cli("create", error="dirty")
        extra.unlink()
        (self.repo / "binary").write_text("changed")
        self.cli("create", error="dirty")
        self.git("add", "binary")
        self.cli("create", error="dirty")
        self.git("restore", "--staged", "--worktree", "binary")
        self.cli("create", record=self.repo / "request.json", error="outside")
        self.record.write_bytes(b"existing")
        self.cli("create", error="error:")
        self.assertEqual(self.record.read_bytes(), b"existing")


if __name__ == "__main__":
    unittest.main()
