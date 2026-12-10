"""Detached approval tests use only disposable, synthetic OpenSSH keys."""
import hashlib
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from kit_approval import sign_approval, verify_approval


class KitApprovalTests(unittest.TestCase):
    def setUp(self):
        work = tempfile.TemporaryDirectory()
        self.addCleanup(work.cleanup)
        self.env = os.environ.copy()
        self.env.pop("SSH_AUTH_SOCK", None)
        self.root = Path(work.name)
        self.kit = self.root / "release kit"
        self.kit.mkdir()
        self.inventory = self.kit / "inventory.json"
        self.inventory.write_bytes(b'{"files": []}\n')
        self.identity = "reviewer@example.invalid"
        self.key = self.root / "test key"
        self.signature = self.root / "inventory.sig"
        self.policy = self.root / "allowed_signers"
        self.generate(self.key)

    def generate(self, key):
        subprocess.run(
            ["ssh-keygen", "-q", "-t", "ed25519", "-N", "", "-C", "test", "-f", key],
            check=True, stdin=subprocess.DEVNULL, env=self.env,
        )
        self.policy.write_bytes(
            self.identity.encode() + b' namespaces="safevote-release-kit-v1" '
            + key.with_suffix(".pub").read_bytes()
        )

    def verify(self):
        verify_approval(self.kit, self.policy, self.identity, self.signature)

    def test_exact_inventory_and_namespace(self):
        original = self.inventory.read_bytes()
        sign_approval(self.kit, self.key, self.signature)
        self.verify()
        self.assertEqual(list(self.kit.iterdir()), [self.inventory])
        self.assertEqual(self.inventory.read_bytes(), original)
        self.inventory.write_bytes(original.rstrip())
        with self.assertRaises(ValueError):
            self.verify()
        self.inventory.write_bytes(original)
        self.verify()
        self.signature.write_bytes(subprocess.check_output(
            ["ssh-keygen", "-Y", "sign", "-n", "another-domain", "-f", self.key],
            input=original, stderr=subprocess.PIPE, env=self.env,
        ))
        with self.assertRaises(ValueError):
            self.verify()

    def test_previously_checked_digest(self):
        expected = hashlib.sha256(self.inventory.read_bytes()).hexdigest()
        self.inventory.write_bytes(b'{"files": ["changed"]}\n')
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            sign_approval(self.kit, self.key, self.signature, expected=expected)
        self.assertFalse(self.signature.exists())
        actual = hashlib.sha256(self.inventory.read_bytes()).hexdigest()
        sign_approval(self.kit, self.key, self.signature, expected=actual)
        verify_approval(self.kit, self.policy, self.identity, self.signature, expected=actual)
        with self.assertRaisesRegex(ValueError, "digest mismatch"):
            verify_approval(self.kit, self.policy, self.identity, self.signature, expected=expected)

    def test_independent_identity_and_policy(self):
        sign_approval(self.kit, self.key, self.signature)
        for identity in ["", " ", "another@example.invalid", self.identity + "\n"]:
            with self.subTest(identity=identity), self.assertRaises(ValueError):
                verify_approval(self.kit, self.policy, identity, self.signature)
        self.generate(self.root / "other")
        with self.assertRaises(ValueError):
            self.verify()

    def test_files_stay_separate(self):
        alias = self.root / "alias"
        alias.symlink_to(self.kit, target_is_directory=True)
        for path in [self.kit / "inside", alias / "inside", self.inventory]:
            with self.subTest(path=path), self.assertRaises(ValueError):
                sign_approval(self.kit, self.key, path)
        self.assertEqual(list(self.kit.iterdir()), [self.inventory])
        sign_approval(self.kit, self.key, self.signature)
        for path in [self.policy, self.signature, self.key]:
            inside = self.kit / path.name
            inside.write_bytes(path.read_bytes())
            inside.chmod(0o600)
        with self.assertRaises(ValueError):
            verify_approval(self.kit, self.kit / self.policy.name, self.identity, self.signature)
        with self.assertRaises(ValueError):
            verify_approval(self.kit, self.policy, self.identity, self.kit / self.signature.name)
        with self.assertRaises(ValueError):
            sign_approval(self.kit, self.kit / self.key.name, self.root / "new.sig")

    def test_no_overwrite_or_following_links(self):
        self.signature.symlink_to(self.inventory)
        with self.assertRaises(ValueError):
            sign_approval(self.kit, self.key, self.signature)
        self.signature.unlink()
        self.signature.write_bytes(b"existing signature")
        with self.assertRaises(ValueError):
            sign_approval(self.kit, self.key, self.signature)
        self.assertEqual(self.signature.read_bytes(), b"existing signature")
        with self.assertRaises(ValueError):
            self.verify()
        self.signature.unlink()
        self.inventory.unlink()
        self.inventory.symlink_to(self.policy)
        with self.assertRaises(ValueError):
            sign_approval(self.kit, self.key, self.signature)
        self.assertFalse(self.signature.exists())


if __name__ == "__main__":
    unittest.main()
