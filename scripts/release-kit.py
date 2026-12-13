#!/usr/bin/env python3
"""Acquire inputs once, then review, approve and reproduce SafeVote offline."""
import argparse
import hashlib
import os
import re
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
import kit_approval
import kit_build
import kit_android
import kit_android_host
import kit_archive_tools
import kit_cvc5_sdk
import kit_inventory
import kit_actions
import kit_browsers
import kit_mirror
import kit_npm
import kit_source
import kit_toolchain
import kit_veil
import kit_veil_downloads
import kit_widgets
import kit_wasm

ROOT = Path(__file__).resolve().parents[1]


def create(target: Path) -> str:
    if target.exists():
        raise ValueError("choose a new kit directory")
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        stage = Path(temp) / "kit"
        stage.mkdir(mode=0o700)
        commit = kit_source.acquire(ROOT, stage)
        # Take pins from the exact archived tree even if the checkout moves.
        source = kit_source.prepare(ROOT, stage, Path(temp))
        for component in (kit_actions, kit_archive_tools, kit_npm, kit_browsers, kit_veil, kit_veil_downloads, kit_cvc5_sdk, kit_widgets, kit_toolchain, kit_wasm, kit_android, kit_android_host):
            print("Collecting " + component.__name__, file=sys.stderr)
            component.acquire(source, stage)
            component.verify(source, stage)
        digest = kit_inventory.write(stage, commit)
        kit_inventory.verify(stage, digest)
        stage.rename(target)
    print(f"Kit for {commit} saved in {target}", file=sys.stderr)
    return digest


def arguments(argv):
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("create", "verify", "approve", "mirror", "build", "reproduce"):
        cmd = sub.add_parser(name, allow_abbrev=False)
        cmd.add_argument("kit", type=Path)
        if name == "create":
            continue
        cmd.add_argument("--digest", required=name == "approve", help="independently retained SHA-256")
        cmd.add_argument("--signature", type=Path, required=name == "approve")
        if name == "approve":
            cmd.add_argument("--key", type=Path, required=True)
            continue
        cmd.add_argument("--allowed-signers", type=Path)
        cmd.add_argument("--identity")
        if name in ("mirror", "build", "reproduce"):
            cmd.add_argument("--output", type=Path, required=True)
        if name in ("build", "reproduce"):
            cmd.add_argument("--private-hacl", action="store_true",
                             help="also check the separate private HACL* desktop candidate in every build")
            cmd.add_argument("--checks", action="store_true",
                             help="also replay Lean proofs, Quint simulations and the clock model when Veil is included")
            cmd.add_argument("--models", action="store_true",
                             help="include --checks, independent kernel replay and all model checks (requires a Veil kit)")
    args = parser.parse_args(argv)
    if getattr(args, "digest", None) is not None and not re.fullmatch("[0-9a-f]{64}", args.digest):
        parser.error("--digest must be a lowercase SHA-256 digest")
    if args.command not in ("approve", "create"):
        policy = (args.signature, args.allowed_signers, args.identity)
        if not all(policy) and (any(item is not None for item in policy) or not args.digest):
            parser.error("provide --digest or all of --signature, --allowed-signers and --identity")
    return args


def main(argv):
    args = arguments(argv)
    if args.kit.is_symlink():
        raise ValueError("the kit directory must not be a symlink")
    kit = args.kit.resolve()
    if args.command == "create":
        print(create(kit))
        return
    if args.command == "approve":
        commit = kit_build.verify(kit, args.digest)
        kit_approval.sign_approval(kit, args.key, args.signature, expected=args.digest)
        print(f"Signed kit for {commit}")
        return
    digest = args.digest
    if args.signature:
        inventory = kit / "inventory.json"
        if inventory.is_symlink() or not inventory.is_file():
            raise ValueError("invalid inventory")
        if digest is None:
            digest = hashlib.sha256(inventory.read_bytes()).hexdigest()
        kit_approval.verify_approval(kit, args.allowed_signers, args.identity, args.signature,
                                    expected=digest)
    if args.command == "verify":
        print(kit_build.verify(kit, digest))
    elif args.command == "mirror":
        print(kit_mirror.copy_verified(args.kit, args.output, digest))
    else:
        if os.path.lexists(args.output):
            raise ValueError("the output directory must not already exist")
        kit_build.run(kit, digest, args.output.resolve(), args.checks, args.command == "reproduce",
                      models=args.models, private_hacl=args.private_hacl)


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (ValueError, OSError, subprocess.CalledProcessError) as exc:
        sys.exit(f"Release kit failed: {exc}")
