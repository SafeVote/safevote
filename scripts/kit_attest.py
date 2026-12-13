#!/usr/bin/env python3
"""Sign a checked build or compare two builders' independently authorized evidence."""
import argparse
import base64
from dataclasses import dataclass
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kit_approval import _external
import kit_inventory
import kit_actions
import kit_browsers
import kit_manifest
import kit_source
import kit_verifier

NAMESPACE = "safevote-build-attestation-v1"


@dataclass(frozen=True)
class Authority:
    identity: str
    allowed_signers: Path
    attestation: Path


def _read(path, limit):
    with os.fdopen(os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK), "rb") as stream:
        data = stream.read(limit + 1)
    if not data or len(data) > limit:
        raise ValueError("empty or oversized build evidence")
    return data


def _validate(kit, digest, manifest, built=None, *, graph=False):
    commit = kit_inventory.verify(kit, digest)
    if kit_source.verify(None, kit, built=built) != commit:
        raise ValueError("source and inventory commits differ")
    with tempfile.TemporaryDirectory() as tmp:
        root = kit_source.prepare(None, kit, Path(tmp))
        kit_actions.verify(root, kit)
        kit_browsers.verify(root, kit)
        kit_manifest.verify(root, kit, manifest, commit, built)
        if graph:
            return kit_verifier.inputs(root, kit, json.loads(manifest), built)


def _json(fields):
    return (json.dumps(fields, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def _statement(digest, identity, manifest, inputs):
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}", identity):
        raise ValueError("invalid builder identity")
    return dict(format="safevote-build-attestation-v3", kit=digest, identity=identity, verifierInputs=inputs,
                manifest=base64.b64encode(manifest).decode("ascii"))


def _ssh(operation, message, *options, namespace=NAMESPACE):
    env = os.environ.copy()
    env.pop("SSH_AUTH_SOCK", None)
    try:
        return subprocess.run(
            ["ssh-keygen", "-q", "-Y", operation, "-n", namespace, *options],
            input=message, capture_output=True, check=True, env=env,
        ).stdout
    except subprocess.CalledProcessError as error:
        raise ValueError(f"OpenSSH signature failed to {operation}") from error


def signature_key(message, signature, *, namespace, identity, policy):
    """Verify the supplied bytes and return the actual key. Only a fresh build
    signature may be self-checked without an external policy."""
    if policy is None and namespace != NAMESPACE:
        raise ValueError("missing signer policy")
    # Ask OpenSSH for the actual verified key, independent of policy aliases,
    # file names and comments. Only a plain Ed25519 key has this encoding.
    if len(signature) > 4096 or not re.fullmatch(
        r"-----BEGIN SSH SIGNATURE-----\n[A-Za-z0-9+/=\n]+-----END SSH SIGNATURE-----\n",
        signature,
    ):
        raise ValueError("invalid OpenSSH signature")
    with tempfile.TemporaryDirectory() as tmp:
        path = Path(tmp) / "evidence.sig"
        path.write_bytes(signature.encode("ascii"))
        options = ["-s", path, "-O", "print-pubkey"]
        if policy is None:
            key = _ssh("check-novalidate", message, *options, namespace=namespace)
        else:
            key = _ssh("verify", message, "-I", identity, "-f", policy,
                       *options, namespace=namespace)
    if not re.fullmatch(rb"ssh-ed25519 [A-Za-z0-9+/]{68}\n", key):
        raise ValueError("expected a plain Ed25519 signing key")
    return key


def attest(kit: Path, manifest: Path, digest: str, identity: str, key: Path, output: Path) -> None:
    """Check every artifact in source/build/manifest.json before creating an attestation."""
    target = _external(kit, output, output=True)
    signing_key = _external(kit, key)
    if (manifest.parts[-3:] != ("source", "build", "manifest.json") or
            manifest.parent.is_symlink() or manifest.parent.parent.is_symlink()):
        raise ValueError("expected a build at source/build/manifest.json")
    path = _external(kit, manifest)
    built = path.parent.parent
    if any(parent.samefile(built) for parent in target.parents):
        raise ValueError("attestation output must be outside the built source tree")
    data = _read(path, kit_manifest.MAX_BYTES)
    inputs = _validate(kit, digest, data, built, graph=True)
    statement = _statement(digest, identity, data, inputs)
    signature = _ssh("sign", _json(statement), "-f", signing_key).decode("ascii")
    signature_key(_json(statement), signature, namespace=NAMESPACE, identity=identity, policy=None)
    with target.open("xb") as stream:
        stream.write(_json(dict(statement, signature=signature)))


def _verified(kit, digest, authority):
    policy = _external(kit, authority.allowed_signers)
    data = _read(_external(kit, authority.attestation), 2 * kit_manifest.MAX_BYTES)
    try:
        record = json.loads(data)
    except (ValueError, RecursionError) as error:
        raise ValueError("invalid build attestation") from error
    if (not isinstance(record, dict) or not isinstance(record.get("signature"), str)
            or not isinstance(record.get("manifest"), str) or not isinstance(record.get("verifierInputs"), dict)):
        raise ValueError("malformed build attestation")
    manifest = base64.b64decode(record["manifest"], validate=True)
    inputs = record["verifierInputs"]
    statement = _statement(digest, authority.identity, manifest, inputs)
    signature = record["signature"]
    # Exact canonical bytes also reject duplicate fields and alternative encodings.
    if data != _json(dict(statement, signature=signature)):
        raise ValueError("unexpected attestation, kit digest or builder identity")
    return manifest, inputs, signature_key(_json(statement), signature, namespace=NAMESPACE,
                                   identity=authority.identity, policy=policy)


def signed_pair(kit: Path, digest: str, first: Authority, second: Authority, *, validated_inputs=None):
    """Verify both signatures and their graph against the approved kit."""
    if first.identity == second.identity or first.allowed_signers.samefile(second.allowed_signers):
        raise ValueError("use distinct builder identities and separate allowed-signers files")
    left, left_inputs, key = _verified(kit, digest, first)
    right, right_inputs, other = _verified(kit, digest, second)
    if key == other:
        raise ValueError("the two builders signed with the same key")
    if left != right:
        raise ValueError("build manifests differ")
    if validated_inputs is None:
        validated_inputs = _validate(kit, digest, left, graph=True)
    if left_inputs != validated_inputs or right_inputs != validated_inputs:
        raise ValueError("signed verifier inputs differ from the approved kit or manifest")
    return left, (key, other)


def compare(kit: Path, digest: str, first: Authority, second: Authority) -> str:
    """Check both signatures and return the agreed manifest's lowercase SHA-256."""
    manifest, _ = signed_pair(kit, digest, first, second)
    return hashlib.sha256(manifest).hexdigest()


def main(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    sub = parser.add_subparsers(dest="command", required=True)
    sign = sub.add_parser("attest", help="check local artifacts and sign their manifest",
                          allow_abbrev=False)
    check = sub.add_parser("compare", help="verify two attestations and print the manifest SHA-256",
                           allow_abbrev=False)
    for cmd in (sign, check):
        cmd.add_argument("kit", type=Path, help="release kit directory")
        cmd.add_argument("--digest", required=True, help="independently approved kit inventory SHA-256")
    sign.add_argument("manifest", type=Path, help="builder's source/build/manifest.json")
    sign.add_argument("--identity", required=True, help="builder principal")
    sign.add_argument("--key", required=True, type=Path, help="external Ed25519 private key file")
    sign.add_argument("--output", required=True, type=Path, help="new attestation outside the kit and the built source tree")
    for side in ("first", "second"):
        check.add_argument(side, type=Path, help=f"{side} builder's attestation")
        check.add_argument(f"--{side}-identity", required=True, help=f"expected {side} principal")
        check.add_argument(f"--{side}-allowed-signers", required=True, type=Path,
                           help=f"external {side} OpenSSH policy for namespace {NAMESPACE}")
    args = parser.parse_args(argv)
    if args.command == "attest":
        attest(args.kit, args.manifest, args.digest, args.identity, args.key, args.output)
    else:
        print(compare(args.kit, args.digest,
                      Authority(args.first_identity, args.first_allowed_signers, args.first),
                      Authority(args.second_identity, args.second_allowed_signers, args.second)))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, OSError) as exc:
        sys.exit(f"Build attestation failed: {exc}")
