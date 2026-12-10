"""Detached OpenSSH approval of exact release inventory bytes.

The caller checks the kit against the inventory separately. No signer or
verification policy is discovered from the kit.
"""
import hashlib
import os
from pathlib import Path
import subprocess
from typing import Optional

NAMESPACE = "safevote-release-kit-v1"


def _inventory(kit: Path, expected: Optional[str]) -> bytes:
    inventory = kit / "inventory.json"
    if inventory.is_symlink() or not inventory.is_file():
        raise ValueError("missing or invalid release kit inventory")
    with os.fdopen(os.open(inventory, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        data = stream.read()
    if expected is not None and hashlib.sha256(data).hexdigest() != expected:
        raise ValueError("release kit inventory digest mismatch")
    return data


def _external(kit: Path, path: Path, *, output: bool = False) -> Path:
    # Resolve parent aliases before creating a file, including on case-insensitive
    # filesystems. Never follow a final symlink or overwrite an existing file.
    path = path.parent.resolve(strict=True) / path.name
    if any(parent.samefile(kit) for parent in path.parents):
        raise ValueError("approval files must be outside the release kit")
    if path.is_symlink() or (path.exists() if output else not path.is_file()):
        raise ValueError("invalid approval file or existing signature output")
    return path


def _run(operation: str, inventory: bytes, *arguments: str) -> bytes:
    # Only the explicitly supplied key file may sign, even when an agent
    # happens to have a matching key loaded.
    env = os.environ.copy()
    env.pop("SSH_AUTH_SOCK", None)
    try:
        result = subprocess.run(
            ["ssh-keygen", "-Y", operation, "-n", NAMESPACE, *arguments],
            input=inventory, capture_output=True, env=env, check=True,
        )
    except FileNotFoundError as error:
        raise ValueError("release approval requires ssh-keygen") from error
    except subprocess.CalledProcessError as error:
        raise ValueError(f"release kit approval failed to {operation}") from error
    return result.stdout


def sign_approval(kit: Path, key: Path, signature: Path, *, expected: Optional[str] = None) -> None:
    """Sign inventory.json with an operator-supplied key into a new file."""
    signing_key = _external(kit, key)
    target = _external(kit, signature, output=True)
    signed = _run("sign", _inventory(kit, expected), "-f", str(signing_key))
    with target.open("xb") as stream:
        stream.write(signed)


def verify_approval(kit: Path, allowed_signers: Path, identity: str, signature: Path,
                    *, expected: Optional[str] = None) -> None:
    """Require the supplied identity under the independently provisioned policy."""
    if not identity or any(c.isspace() or not c.isprintable() for c in identity):
        raise ValueError("invalid release approver identity")
    policy = _external(kit, allowed_signers)
    signed = _external(kit, signature)
    _run("verify", _inventory(kit, expected), "-I", identity, "-f", str(policy), "-s", str(signed))
