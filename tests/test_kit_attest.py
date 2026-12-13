"""Release attestation checks with disposable builders and a miniature release kit."""
from dataclasses import replace
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT / "tests"))
import kit_actions
import kit_attest as attest
import kit_inventory
import kit_source
from kit_reactor_fixture import fixture as reactor_fixture
from test_kit_actions import upstream
from test_kit_manifest import encode, fixture, verifier_fixture


def action_fixture(source: Path, kit: Path):
    """Include a real, locally generated action in the signed miniature release."""
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        cache = base / "archives"
        cache.mkdir()
        pin = upstream(base, cache, "checkout")
        workflow = source / ".github/workflows/build.yml"
        workflow.parent.mkdir(parents=True)
        workflow.write_text("name: Build\non: workflow_dispatch\njobs:\n  build:\n"
                            "    runs-on: ubuntu-24.04\n    steps:\n"
                            f"      - uses: actions/checkout@{pin['revision']}\n")
        (source / "scripts/kit_actions.json").write_bytes(encode({"checkout": pin}))
        with patch.dict(os.environ, SAFEVOTE_KIT_ACTIONS=str(cache)):
            kit_actions.acquire(source, kit)


class AttestationTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.kit = self.root / "release kit"
        self.source = self.root / "inputs"
        self.built = self.root / "build one/source"
        self.manifest = self.built / "build/manifest.json"
        raw = fixture(self.source, self.kit, self.built, "0" * 40, *kit_inventory._host())
        verifier_fixture(self.source, self.kit, self.built)
        action_fixture(self.source, self.kit)
        raw = reactor_fixture(self.source, self.kit, self.built, raw)
        shutil.copytree(self.source, self.built, dirs_exist_ok=True)
        env = {"PATH": os.environ["PATH"], "GIT_CONFIG_NOSYSTEM": "1",
               "GIT_CONFIG_GLOBAL": os.devnull}
        for command in (["init", "-q", "--template="], ["add", "-A"], ["commit", "-qm", "fixture"]):
            subprocess.run(["git", "-c", "user.name=Builder", "-c", "user.email=test@example.invalid",
                            "-c", "core.hooksPath=/dev/null", *command],
                           env=env, cwd=self.source, check=True)
        commit = kit_source.acquire(self.source, self.kit)
        (self.kit / "inventory.json").unlink()
        self.digest = kit_inventory.write(self.kit, commit)
        self.data = encode(dict(json.loads(raw), commit=commit))
        self.manifest.write_bytes(self.data)
        self.first = self.authority("alice")
        self.second = self.authority("bob")

    def authority(self, name, algorithm="ed25519"):
        key = self.root / name
        subprocess.run(["ssh-keygen", "-q", "-t", algorithm, "-N", "", "-C", "fixture", "-f", key],
                       check=True, stdin=subprocess.DEVNULL, env={"PATH": os.environ["PATH"]})
        policy = self.root / (name + ".allowed")
        policy.write_text(f'{name} namespaces="{attest.NAMESPACE}" ' + key.with_suffix(".pub").read_text())
        return attest.Authority(name, policy, self.root / (name + ".attestation"))

    def sign(self, who, key=None):
        attest.attest(self.kit, self.manifest, self.digest, who.identity,
                      key or self.root / who.identity, who.attestation)

    def compare(self):
        return attest.compare(self.kit, self.digest, self.first, self.second)

    def test_cli_and_evidence_without_artifacts(self):
        cmd = [sys.executable, "-IB", ROOT / "scripts/kit_attest.py"]
        for who in (self.first, self.second):
            subprocess.run([*cmd, "attest", self.kit, self.manifest, "--digest", self.digest,
                            "--identity", who.identity, "--key", self.root / who.identity,
                            "--output", who.attestation], check=True)
        shutil.rmtree(self.built)
        result = subprocess.check_output(
            [*cmd, "compare", self.kit, self.first.attestation, self.second.attestation,
             "--digest", self.digest, "--first-identity", "alice", "--second-identity", "bob",
             "--first-allowed-signers", self.first.allowed_signers,
             "--second-allowed-signers", self.second.allowed_signers], text=True)
        self.assertEqual(result, hashlib.sha256(self.data).hexdigest() + "\n")
        (self.kit / "extra").write_text("changed after signing")
        with self.assertRaises(ValueError):
            self.compare()

    def test_browser_check_precedes_signing(self):
        with patch.object(attest.kit_browsers, "verify", side_effect=ValueError("wrong engines")) as verify, \
                patch.object(attest, "_ssh") as sign:
            with self.assertRaisesRegex(ValueError, "wrong engines"):
                self.sign(self.first)
            verify.assert_called_once()
            self.assertEqual(verify.call_args.args[1], self.kit)
            sign.assert_not_called()

    def test_changed_action_index_refused_before_signing(self):
        (self.kit / "ci-actions/index.json").write_text("{}")
        (self.kit / "inventory.json").unlink()
        self.digest = kit_inventory.write(self.kit, json.loads(self.data)["commit"])
        with patch.object(attest, "_ssh") as sign:
            with self.assertRaisesRegex(ValueError, "action dependency index mismatch"):
                self.sign(self.first)
            sign.assert_not_called()

    def test_same_key_under_two_names(self):
        self.sign(self.first)
        self.second.allowed_signers.write_text("bob " + (self.root / "alice.pub").read_text())
        self.sign(self.second, self.root / "alice")
        with self.assertRaisesRegex(ValueError, "same key"):
            self.compare()

    def test_identity_and_policy(self):
        self.sign(self.first)
        self.sign(self.second)
        with self.assertRaisesRegex(ValueError, "distinct"):
            attest.compare(self.kit, self.digest, self.first, replace(self.second, identity="alice"))
        with self.assertRaisesRegex(ValueError, "distinct"):
            attest.compare(self.kit, self.digest, self.first,
                           replace(self.second, allowed_signers=self.first.allowed_signers))
        self.second.allowed_signers.write_text("bob " + (self.root / "alice.pub").read_text())
        with self.assertRaises(ValueError):
            self.compare()
        self.second.allowed_signers.write_text("alias " + (self.root / "bob.pub").read_text())
        self.second = replace(self.second, identity="alias")
        record = json.loads(self.second.attestation.read_bytes())
        self.second.attestation.write_bytes(attest._json(dict(record, identity="alias")))
        with self.assertRaisesRegex(ValueError, "verify"):
            self.compare()

    def test_swapped_reactor_content_and_wrong_provider(self):
        module = self.built / "build/wasm/draft.wasm"
        original = module.read_bytes()
        module.write_bytes((self.built / "build/wasm/format2.wasm").read_bytes())
        with self.assertRaisesRegex(ValueError, "Wasm module differs"):
            self.sign(self.first)
        module.write_bytes(original)
        sidecar = self.built / "build/wasm/draft.wasm.json"
        original = sidecar.read_bytes()
        sidecar.write_bytes(original + b" ")
        with self.assertRaisesRegex(ValueError, "Wasm link differs"):
            self.sign(self.first)
        sidecar.write_bytes(original)
        report = json.loads(self.data)
        links = report["reactors"]["format2"]["link"]
        links.remove(next(arg for arg in links if arg.endswith("/Hacl_GenericField32.c")))
        self.manifest.write_bytes(encode(report))
        with self.assertRaisesRegex(ValueError, "arithmetic provider"):
            self.sign(self.first)
        del report["reactors"]
        self.manifest.write_bytes(encode(report))
        with self.assertRaisesRegex(ValueError, "both Wasm link records"):
            self.sign(self.first)
        self.assertFalse(self.first.attestation.exists())

    def test_carrier_checked_even_with_matching_file_hash(self):
        name = "build/web/remote/offline.html"
        path = self.built / name
        path.write_bytes(b"other public verifier")
        report = json.loads(self.data)
        report["files"]["web"][name] = hashlib.sha256(path.read_bytes()).hexdigest()
        self.manifest.write_bytes(encode(report))
        with self.assertRaisesRegex(ValueError, "wrong embedded format2"):
            self.sign(self.first)

    def test_native_link_inputs_checked_before_signing(self):
        rsp = self.built / ".lake/build/bin/safevote.rsp"
        original = rsp.read_text()
        for changed in (original.replace('".lake/build/ir/Main.c.o.export"\n', ''),
                        original.replace("SafeVote/Checked", "SafeVote/Other"),
                        original.replace("SafeVote/Checked", "SafeVote.Checked"),
                        original + '".lake/build/ir/Main.c.o.export"\n',
                        original + '"unreviewed.o"\n'):
            rsp.write_text(changed)
            with self.subTest(changed=changed), patch.object(attest, "_ssh") as sign:
                with self.assertRaisesRegex(ValueError, "native verifier"):
                    self.sign(self.first)
                sign.assert_not_called()
        rsp.unlink()
        with self.assertRaisesRegex(ValueError, "linker response"):
            self.sign(self.first)

    def test_two_valid_signatures_cannot_omit_or_swap_artifact_edges(self):
        self.sign(self.first)
        self.sign(self.second)
        originals = [json.loads(w.attestation.read_bytes()) for w in (self.first, self.second)]
        for label in ("all", "module", "compiler", "recipe", "provider", "wasm-sdk", "output"):
            for who, original in zip((self.first, self.second), originals):
                statement = json.loads(json.dumps(original))
                del statement["signature"]
                graph = statement["verifierInputs"]
                if label == "all":
                    del statement["verifierInputs"]
                elif label == "module":
                    del graph["linkedSources"]["SafeVote/Checked.lean"]
                elif label == "compiler":
                    archive = next(k for k in graph["kitFiles"] if k.startswith("toolchain/"))
                    graph["kitFiles"][archive] = graph["kitFiles"]["source/source.tar"]
                elif label == "provider":
                    del graph["wasm"]["modules"]["draft"]["providerFiles"]["Hacl_Bignum.c"]
                elif label == "wasm-sdk":
                    archive = next(k for k in graph["wasm"]["kitFiles"] if "wasi-sdk" in k)
                    del graph["wasm"]["kitFiles"][archive]
                elif label == "recipe":
                    del graph["recipe"]["lakefile.toml"]
                else:
                    graph["sha256"] = "0" * 64
                signature = attest._ssh("sign", attest._json(statement), "-f", self.root / who.identity)
                who.attestation.write_bytes(attest._json(dict(statement, signature=signature.decode())))
            with self.subTest(label=label), self.assertRaisesRegex(ValueError, "malformed|verifier inputs"):
                self.compare()

    def test_source_drift_stops_before_signing(self):
        # The approved kit, manifest and every output hash still agree.
        lock = self.built / "package-lock.json"
        original = lock.read_bytes()
        with patch.object(attest, "_ssh") as sign:
            for contents in (original + b" ", None):
                with self.subTest(missing=contents is None):
                    if contents is None:
                        lock.unlink()
                    else:
                        lock.write_bytes(contents)
                    with self.assertRaisesRegex(ValueError, "tracked build input"):
                        self.sign(self.first)
                    sign.assert_not_called()
                    self.assertFalse(self.first.attestation.exists())
        lock.write_bytes(original)
        self.sign(self.first)

    def test_changed_build_and_bad_digest(self):
        changed = self.built / ".lake/build/bin/safevote"
        changed.write_bytes(b"rebuilt")
        with self.assertRaises(ValueError):
            self.sign(self.first)
        self.assertFalse(self.first.attestation.exists())
        modified = json.loads(self.data)
        modified["files"]["verifier"][".lake/build/bin/safevote"] = hashlib.sha256(b"rebuilt").hexdigest()
        self.manifest.write_bytes(encode(modified))
        self.sign(self.second)
        changed.write_bytes(b".lake/build/bin/safevote")
        self.manifest.write_bytes(self.data)
        self.sign(self.first)
        with self.assertRaisesRegex(ValueError, "manifests differ"):
            self.compare()
        with self.assertRaises(ValueError):
            attest.compare(self.kit, "0" * 64, self.first, self.second)

    def test_exact_evidence_and_namespace(self):
        self.sign(self.first)
        self.sign(self.second)
        original = self.first.attestation.read_bytes()
        record = json.loads(original)
        statement = {k: v for k, v in record.items() if k != "signature"}
        wrong = subprocess.check_output(
            ["ssh-keygen", "-q", "-Y", "sign", "-n", "safevote-release-kit-v1",
             "-f", self.root / "alice"], input=attest._json(statement),
            env={"PATH": os.environ["PATH"]}).decode()
        for changed in (original + b" ", original[:-5], b"[]",
                        attest._json(dict(record, signature=wrong)),
                        attest._json(dict(record, kit="f" * 64)),
                        attest._json(dict(record, manifest="QQ==")),
                        attest._json(dict(record, extra=True))):
            self.first.attestation.write_bytes(changed)
            with self.assertRaises(ValueError):
                self.compare()
        self.first.attestation.write_bytes(original)
        self.assertEqual(self.compare(), hashlib.sha256(self.data).hexdigest())

    def test_external_inputs_and_new_output(self):
        self.sign(self.first)
        with self.assertRaises(ValueError):
            self.sign(self.first)
        for path in (self.kit / "unexpected", self.manifest):
            with self.assertRaises(ValueError):
                self.sign(replace(self.second, attestation=path))
        alias = self.root / "build alias"
        alias.symlink_to(self.built, target_is_directory=True)
        for folder in (self.built, self.built / "build/web", alias / "build/web"):
            output = folder / "attestation.json"
            with self.assertRaisesRegex(ValueError, "outside the built source tree"):
                self.sign(replace(self.second, attestation=output))
            self.assertFalse(output.exists())
        link = self.root / "alias"
        link.symlink_to(self.first.allowed_signers)
        with self.assertRaises(ValueError):
            self.sign(replace(self.second, attestation=link))
        with self.assertRaises(ValueError):
            self.sign(replace(self.second, identity="*"), self.root / "bob")
        self.assertFalse(self.second.attestation.exists())

    def test_only_plain_ed25519(self):
        other = self.authority("other", "ecdsa")
        with self.assertRaisesRegex(ValueError, "Ed25519"):
            self.sign(other)
        self.assertFalse(other.attestation.exists())


if __name__ == "__main__":
    unittest.main()
