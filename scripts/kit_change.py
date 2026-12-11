"""Reconstruct change reviews and check, sign or replay a stopped installation observation."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import stat
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from kit_approval import _external
from kit_attest import Authority, signed_pair, _ssh, _validate as validate_release, signature_key
import kit_manifest

MAX_DETAILS = 64 * 1024
MAX_REQUEST = 8 * 1024 * 1024
MAX_CONFIGURATION = 1024 * 1024
MAX_INVENTORY = 8 * 1024 * 1024
OBSERVATION = "safevote-installation-observation-v1"
PREFLIGHT = ("check-activation", "check-release")
RELEASE = ("check-release", "audit-release")
PINNED_REPLY = (*PREFLIGHT, "audit-release")
SAVED_REPLY = ("recover-observation", *PINNED_REPLY)
EXAMINER = ("issue-challenge", "retire-challenge", "accept-observation", *SAVED_REPLY)
INSPECT = ("verify-installed", "attest-installed", *PREFLIGHT)


def _canonical(value):
    return (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode("ascii")


def _read(path, limit):
    if path.is_symlink() or not path.is_file():
        raise ValueError(f"expected a regular file: {path}")
    with path.open("rb") as stream:
        data = stream.read(limit + 1)
    if len(data) > limit:
        raise ValueError(f"file exceeds {limit} bytes: {path}")
    return data


def _unique(pairs):
    fields = dict(pairs)
    if len(fields) != len(pairs):
        raise ValueError("duplicate change detail")
    return fields


def _details(path):
    details = json.loads(_read(path, MAX_DETAILS).decode("utf-8"), object_pairs_hook=_unique)
    single = {"rationale", "risk", "compatibility", "recovery"}
    lists = {"requirements", "tests"}
    if not isinstance(details, dict) or set(details) != single | lists:
        raise ValueError("expected rationale, requirements, risk, compatibility, tests and recovery")
    for key, value in details.items():
        items = value if key in lists else [value]
        if (not isinstance(items, list) or not items or
                any(not isinstance(v, str) or not v.strip() or "\0" in v for v in items)):
            raise ValueError(f"invalid or empty change detail: {key}")
        for item in items:
            item.encode("utf-8")  # Reject JSON escapes for unpaired surrogates.
    return details


def _git(*args):
    with subprocess.Popen(["git", "--no-replace-objects", *args], stdout=subprocess.PIPE) as proc:
        output = proc.stdout.read(MAX_REQUEST + 1)
        if len(output) > MAX_REQUEST:
            proc.kill()
            raise ValueError("Git output exceeds the change review limit")
        if proc.wait():
            raise ValueError(f"Git {args[0]} failed")
    return output


def _revision(oid):
    if not re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", oid):
        raise ValueError("expected a full lowercase Git commit ID")
    if _git("rev-parse", "--verify", oid + "^{commit}").strip().decode() != oid:
        raise ValueError("expected an exact commit ID")
    return {"commit": oid, "tree": _git("rev-parse", "--verify", oid + "^{tree}").strip().decode()}


def _areas(path):
    # Routing hints only. A path cannot determine the required approvals.
    name = path.rsplit("/", 1)[-1]
    areas = []
    if path.startswith(("SafeVote/", "docs/spec/", "remote/format2/", "engine/")):
        areas.append("protocol")
    if path.startswith(("SafeVote/Format2/", "SafeVote/Sig", "SafeVote/Profile/",
                        "remote/format2/", "engine/")):
        areas.append("cryptography")
    if path.startswith(("SafeVote/Format2/", "SafeVote/Core.lean", "SafeVote/Reconcile", "docs/spec/")):
        areas.append("election-rules")
    if path.startswith(("ui/", "remote/organizer/")):
        areas.append("interfaces")
    if name.endswith(".lean"):
        areas.append("proofs")
    if name in ("package.json", "package-lock.json", "lake-manifest.json", "lean-toolchain") or \
            path.startswith("third_party/"):
        areas.append("dependencies")
    if path.startswith(("scripts/", ".github/", "wasm/")) or name in ("Makefile", "lakefile.toml"):
        areas.append("build")
    if path.startswith("deploy/") or name.endswith((".sql", ".toml", ".yml", ".yaml", ".json")):
        areas.append("deployment-config")
    if path.startswith(("tests/", "specs/")):
        areas.append("tests")
    if path.startswith("docs/") or name.endswith(".md"):
        areas.append("documentation")
    return areas or ["other"]


def _side(mode, oid):
    return None if mode == "000000" else {"mode": mode, "oid": oid}


def _changes(base, candidate):
    # Compare trees directly. Ignore rename heuristics, external diff drivers,
    # text conversions and local path ordering. Keep every deleted path.
    raw = _git("diff-tree", "-r", "--raw", "-z", "--no-color", "--no-renames", "--no-abbrev",
               "--no-ext-diff", "--no-textconv", "--no-relative", "--ignore-submodules=none",
               base["tree"], candidate["tree"], "--")
    if raw.count(b"\0") > 20000:
        raise ValueError("more than 10000 changed paths")
    fields = raw.split(b"\0")
    if not raw or fields.pop() or len(fields) % 2:
        raise ValueError("empty or malformed tree diff")
    changes = []
    for i in range(0, len(fields), 2):
        before, after, old, new, status = fields[i].decode("ascii").split()
        path = fields[i + 1].decode("utf-8")
        if not before.startswith(":") or status not in ("A", "D", "M", "T") or not path:
            raise ValueError("unexpected Git diff entry")
        changes.append(dict(path=path, status=status, areas=_areas(path),
                            before=_side(before[1:], old), after=_side(after, new)))
    return sorted(changes, key=lambda row: row["path"])


def request(base, candidate, details):
    """Read only the named commit objects and supplied review details."""
    base, candidate = _revision(base), _revision(candidate)
    changes = _changes(base, candidate)
    data = _canonical(dict(version=1, base=base, candidate=candidate, changes=changes,
                           diff_sha256=hashlib.sha256(_canonical(changes)).hexdigest(),
                           details=_details(details)))
    if len(data) > MAX_REQUEST:
        raise ValueError("change request exceeds size limit")
    return data


def _review_file(root, kit, path):
    # Expected inputs and signer policies must come from outside both trees.
    return _external(kit, _external(root, path))


def _checked_bytes(root, kit, path, expected, limit, label):
    # Neither paths nor file contents belong in the statement or diagnostic.
    try:
        file = _review_file(root, kit, path)
        flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
        with os.fdopen(os.open(file, flags), "rb") as stream:
            info = os.fstat(stream.fileno())
            if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                    not 0 < info.st_size <= limit):
                raise ValueError
            data = stream.read(limit + 1)
            if len(data) != info.st_size:
                raise ValueError
    except (OSError, RuntimeError, ValueError):
        raise ValueError(f"invalid {label} file") from None
    if hashlib.sha256(data).hexdigest() != expected:
        raise ValueError(f"{label} digest mismatch")
    return data


def _review_statement(args, root, data):
    # Independently supplied commitments, never read from either signature.
    kit = args.kit
    directory = kit.resolve()
    if (kit.is_symlink() or not kit.is_dir() or
            any(parent.samefile(root) for parent in (directory, *directory.parents))):
        raise ValueError("expected a release kit outside the checkout")
    raw = _read(_review_file(root, kit, args.baseline), MAX_DETAILS)
    baseline = json.loads(raw.decode("utf-8"), object_pairs_hook=_unique)
    digests = {"definition", "election", "inventory_sha256", "manifest_sha256",
               "configuration_sha256", "peer_manifest_sha256"}
    if (not isinstance(baseline, dict) or set(baseline) != digests | {"tag"} or
            any(not isinstance(baseline[k], str) or not re.fullmatch("[0-9a-f]{64}", baseline[k])
                for k in digests)):
        raise ValueError("expected a release tag, both pins and four SHA-256 digests")
    _checked_bytes(root, kit, args.configuration, baseline["configuration_sha256"],
                   MAX_CONFIGURATION, "effective configuration")
    tag = baseline["tag"]
    if not isinstance(tag, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._/-]{0,254}", tag):
        raise ValueError("invalid release tag")
    ref = "refs/tags/" + tag
    _git("check-ref-format", ref)
    # Pin the annotated tag object itself as well as its peeled commit.
    oid = _git("show-ref", "--verify", "--hash", ref).strip().decode()
    if _git("rev-parse", "--verify", oid + "^{commit}").strip().decode() != args.candidate:
        raise ValueError("release tag does not identify the candidate")
    identities = (args.authority_identity, args.reviewer_identity)
    if identities[0] == identities[1] or any(
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}", name) for name in identities):
        raise ValueError("expected two distinct review identities")
    manifest = _checked_bytes(root, kit, args.manifest, baseline["manifest_sha256"],
                              kit_manifest.MAX_BYTES, "release manifest")
    inventory = (kit / "inventory.json").lstat()
    if not stat.S_ISREG(inventory.st_mode) or not 0 < inventory.st_size <= MAX_INVENTORY:
        raise ValueError("invalid release inventory file")
    # The same validation as the builder comparison ties the supplied bytes
    # to the host, kit tree, archived source and complete release profile.
    inputs = validate_release(kit, baseline["inventory_sha256"], manifest, graph=args.command in RELEASE)
    report = json.loads(manifest)
    if report["commit"] != args.candidate:
        raise ValueError("release evidence does not identify the candidate")
    # The host release checker above fixes the candidate's complete web inventory.
    # Compare those exact bytes with the report obtained from the other builder.
    peer_bytes = _checked_bytes(root, kit, args.peer_manifest, baseline["peer_manifest_sha256"],
                                kit_manifest.MAX_BYTES, "peer manifest")
    peer = json.loads(peer_bytes.decode("utf-8"), object_pairs_hook=_unique)
    platforms = {"linux": "darwin", "darwin": "linux"}
    peer_system = platforms[report["platform"].split("-")[0]]
    if (not isinstance(peer, dict) or peer.get("format") != report["format"] or
            peer.get("commit") != args.candidate or
            peer.get("platform") not in {peer_system + "-x64", peer_system + "-arm64"} or
            not isinstance(peer.get("files"), dict) or
            peer["files"].get("web") != report["files"]["web"] or
            peer.get("reactors") != report.get("reactors")):
        raise ValueError("peer build differs in candidate, platform or web inventory")
    statement = dict(format="safevote-change-review-v2", baseline=baseline, tag_object=oid,
                     base=args.base, candidate=args.candidate,
                     request_sha256=hashlib.sha256(data).hexdigest(),
                     authority=identities[0], reviewer=identities[1])
    return statement, report["files"], inputs


def _verify_reviews(args, root, message):
    policies = [_review_file(root, args.kit, path) for path in
                (args.authority_allowed_signers, args.reviewer_allowed_signers)]
    if policies[0].samefile(policies[1]) or any(p.stat().st_nlink != 1 for p in policies):
        raise ValueError("use separate review policies")
    keys = []
    for role, identity, policy, file in (
        ("authority", args.authority_identity, policies[0], args.authority_signature),
        ("reviewer", args.reviewer_identity, policies[1], args.reviewer_signature),
    ):
        signature = _read(_review_file(root, args.kit, file), 4096).decode("ascii")
        keys.append(signature_key(message, signature, policy=policy, identity=identity,
                                  namespace=f"safevote-change-{role}-v1"))
    if keys[0] == keys[1]:
        raise ValueError("the two reviews used the same key")
    return keys


def _challenge(args, root, claim, policy):
    """Issue or check the exact request and identify its single decision slot."""
    store = args.challenge_store
    info = store.lstat()
    directory = store.resolve(strict=True)
    if (not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077
            or any(p.samefile(tree) for tree in (root, args.kit)
                   for p in (directory, *directory.parents))):
        raise ValueError("use a private examiner directory outside the checkout and kit")
    request = _canonical(dict(claim=claim, policy_sha256=hashlib.sha256(policy).hexdigest()))
    issued = directory / (args.challenge + ".issued")
    if args.command == "issue-challenge":
        _retain(issued, request)
    elif _read(issued, 8192) != request:
        raise ValueError("request does not match the issued challenge")
    # Keep the original exclusive pathname so even an older accepting process
    # competes for the same slot. A retirement is never a signed observation.
    retirement = _canonical(dict(format="safevote-retired-challenge-v1", challenge=args.challenge,
                                 issued_sha256=hashlib.sha256(request).hexdigest()))
    return directory / (args.challenge + ".accepted"), retirement


def _sync_directory(directory):
    fd = os.open(directory, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def _retain(target, content):
    # Reserve once, even across concurrent examiners. An interrupted write
    # leaves the name occupied and must be investigated before proceeding.
    try:
        fd = os.open(target, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        raise ValueError("challenge already recorded or interrupted") from None
    with os.fdopen(fd, "wb") as output:
        output.write(content)
        output.flush()
        os.fsync(output.fileno())
    _sync_directory(target.parent)


def _recover(target):
    # An interrupted examiner might have written a whole reply without
    # syncing it. Never create, truncate or complete an occupied slot here.
    try:
        fd = os.open(target, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        raise ValueError("no saved examiner reply") from None
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(fd)
        if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1 or
                info.st_uid != os.getuid() or info.st_mode & 0o077 or not 0 < info.st_size <= 8192):
            raise ValueError("expected a complete private examiner reply")
        data = stream.read(8193)
        if len(data) != info.st_size:
            raise ValueError("examiner reply changed during recovery")
        os.fsync(fd)
    _sync_directory(target.parent)
    return data


def _builders(args, root, baseline, other_keys, inputs):
    """Bind the agreed build to the exact manifest already checked by _review_statement."""
    identities = {args.authority_identity, args.reviewer_identity, args.operator_identity}
    policies = [args.authority_allowed_signers, args.reviewer_allowed_signers,
                args.operator_allowed_signers]
    builders = []
    for side in ("first", "second"):
        identity = getattr(args, side + "_identity")
        policy = _review_file(root, args.kit, getattr(args, side + "_allowed_signers"))
        evidence = _review_file(root, args.kit, getattr(args, side + "_attestation"))
        if identity in identities:
            raise ValueError("expected distinct builder and installation identities")
        if policy.stat().st_nlink != 1 or any(policy.samefile(p) for p in policies):
            raise ValueError("use separate builder policies")
        identities.add(identity)
        policies.append(policy)
        builders.append(Authority(identity, policy, evidence))
    manifest, keys = signed_pair(args.kit, baseline["inventory_sha256"], *builders, validated_inputs=inputs)
    if hashlib.sha256(manifest).hexdigest() != baseline["manifest_sha256"]:
        raise ValueError("builders signed a different release manifest")
    if any(key in other_keys for key in keys):
        raise ValueError("a builder and another release role used the same key")
    return [dict(identity=builder.identity, key_sha256=hashlib.sha256(key).hexdigest())
            for builder, key in zip(builders, keys)]


def _observation(args, root, report, statement, keys, inputs):
    """Reconstruct the signed observation entirely from independently checked inputs."""
    if args.command == "issue-challenge":
        args.challenge = secrets.token_hex(32)
    identity = args.operator_identity
    if (identity in (args.authority_identity, args.reviewer_identity) or
            not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9@._+-]{0,254}", identity)):
        raise ValueError("expected a distinct operator identity")
    if (not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}", args.site) or
            not re.fullmatch("[0-9a-f]{64}", args.challenge)):
        raise ValueError("expected a site label and a 32-byte lowercase hex challenge")
    policy = _review_file(root, args.kit, args.operator_allowed_signers)
    if (policy.stat().st_nlink != 1 or policy.samefile(args.authority_allowed_signers)
            or policy.samefile(args.reviewer_allowed_signers)):
        raise ValueError("use a separate operator policy")
    claim = dict(format=OBSERVATION, operator=identity, site=args.site, challenge=args.challenge,
                 installation=report, configuration_sha256=statement["baseline"]["configuration_sha256"],
                 authority_key_sha256=hashlib.sha256(keys[0]).hexdigest(),
                 reviewer_key_sha256=hashlib.sha256(keys[1]).hexdigest())
    snapshot = None
    if args.command in EXAMINER:
        snapshot = _read(policy, MAX_DETAILS)
        decision, retirement = _challenge(args, root, claim, snapshot)
        if args.command == "issue-challenge":
            print(args.challenge)
            return
        if args.command == "retire-challenge":
            _retain(decision, retirement)
            print("retired", args.challenge)
            return
    message = _canonical(claim)
    signing = args.command == "attest-installed"
    if signing:
        # Never sign an earlier report supplied from a file. The caller has just
        # checked this stopped installation against the signed manifest.
        output = _external(root, args.observation, output=True)
        output = _external(args.kit, output, output=True)
        if any(parent.samefile(args.installed) for parent in output.parents):
            raise ValueError("store the observation outside the installation")
        key = _review_file(root, args.kit, args.operator_key)
        if key.stat().st_nlink != 1:
            raise ValueError("expected a single-link operator key")
        signature = _ssh("sign", message, "-f", key, namespace=OBSERVATION).decode("ascii")
    else:
        if args.command in SAVED_REPLY:
            raw = _recover(decision)
            if raw == retirement:
                raise ValueError("challenge retired without acceptance")
        else:
            raw = _read(_review_file(root, args.kit, args.observation), 8192)
        parsed = json.loads(raw.decode("ascii"))
        signature = parsed.get("signature") if isinstance(parsed, dict) else None
        if not isinstance(signature, str) or raw != _canonical(dict(claim, signature=signature)):
            raise ValueError("unexpected installation observation")
    with tempfile.TemporaryDirectory() as tmp:
        if snapshot is not None:
            # OpenSSH must see the exact policy bytes checked against issuance,
            # even if the original policy is replaced while this command runs.
            policy = Path(tmp) / "operator.allowed"
            policy.write_bytes(snapshot)
        signer = signature_key(message, signature, namespace=OBSERVATION, identity=identity, policy=policy)
    if signer in keys:
        raise ValueError("operator and a review role used the same key")
    record = _canonical(dict(claim, signature=signature))
    if signing:
        with output.open("xb") as stream:
            stream.write(record)
    elif args.command == "accept-observation":
        _retain(decision, record)
    digest = hashlib.sha256(record).hexdigest()
    if args.command in PINNED_REPLY:
        if args.accepted_sha256 != digest:
            raise ValueError("accepted observation digest mismatch")
        result = dict(format="safevote-activation-check-v1", site=args.site,
                      observation_sha256=digest, installation=report)
        if args.command in RELEASE:
            baseline = statement["baseline"]
            result.update(format="safevote-release-check-v1", inventory_sha256=baseline["inventory_sha256"],
                          builders=_builders(args, root, baseline, (*keys, signer), inputs))
        if args.command == "audit-release":
            # Reconstruct the earlier report, including the ordered builder
            # identities and key digests. Never emit a current preflight here.
            recorded = hashlib.sha256(_canonical(result)).hexdigest()
            if recorded != args.report_sha256:
                raise ValueError("historical release report digest mismatch")
            result = dict(format="safevote-release-audit-v1", site=args.site,
                          report_sha256=recorded, installation_inspected=False)
        sys.stdout.buffer.write(_canonical(result))
    else:
        print(digest)


def _owner_uid(value):
    if not re.fullmatch(r"(?:0|[1-9][0-9]{0,9})", value) or int(value) >= 0xffffffff:
        raise argparse.ArgumentTypeError("expected a decimal POSIX owner UID")
    return int(value)


def main():
    parser = argparse.ArgumentParser(description=__doc__, allow_abbrev=False)
    commands = parser.add_subparsers(dest="command", required=True)
    observations = ("attest-installed", "verify-observation", *EXAMINER)
    review_commands = ("statement", "verify-reviews", "verify-installed", *observations)
    for name in ("create", "check", *review_commands):
        cmd = commands.add_parser(name, allow_abbrev=False)
        cmd.add_argument("base", help="full base commit ID")
        cmd.add_argument("candidate", help="full candidate commit ID")
        cmd.add_argument("details", type=Path, help="review details JSON")
        cmd.add_argument("record", type=Path, help="change request JSON")
        if name in review_commands:
            cmd.add_argument("--baseline", type=Path, required=True, help="expected release inputs")
            cmd.add_argument("--kit", type=Path, required=True, help="complete offline release kit directory")
            cmd.add_argument("--manifest", type=Path, required=True, help="agreed release manifest file")
            cmd.add_argument("--peer-manifest", type=Path, required=True, help="other platform’s build manifest")
            cmd.add_argument("--configuration", type=Path, required=True,
                             help="effective configuration file outside the checkout (1 byte to 1 MiB)")
            for role in ("authority", "reviewer"):
                cmd.add_argument(f"--{role}-identity", required=True)
                if name != "statement":
                    cmd.add_argument(f"--{role}-allowed-signers", type=Path, required=True)
                    cmd.add_argument(f"--{role}-signature", type=Path, required=True)
            if name in INSPECT:
                cmd.add_argument("--installed", type=Path, required=True,
                                 help="stopped installation containing only the manifest artifacts")
            if name in ("verify-installed", *observations):
                cmd.add_argument("--owner-uid", type=_owner_uid, required=True,
                                 help="expected POSIX owner UID from the installation policy")
            if name in RELEASE:
                for side in ("first", "second"):
                    cmd.add_argument(f"--{side}-identity", required=True)
                    cmd.add_argument(f"--{side}-allowed-signers", type=Path, required=True)
                    cmd.add_argument(f"--{side}-attestation", type=Path, required=True)
            if name == "audit-release":
                cmd.add_argument("--report-sha256", required=True,
                                 help="independently retained SHA-256 of the earlier check-release output")
            if name in PINNED_REPLY:
                cmd.add_argument("--accepted-sha256", required=True,
                                 help="independently retained SHA-256 from the examiner's acceptance")
            if name in observations:
                cmd.add_argument("--site", required=True, help="independently assigned site label")
                if name in EXAMINER:
                    cmd.add_argument("--challenge-store", type=Path, required=True,
                                     help="private local directory held by the examiner")
                if name != "issue-challenge":
                    cmd.add_argument("--challenge", required=True, help="examiner's fresh 32-byte hex challenge")
                if name in ("attest-installed", "accept-observation", "verify-observation"):
                    cmd.add_argument("--observation", type=Path, required=True, help="signed installation record")
                cmd.add_argument("--operator-identity", required=True)
                cmd.add_argument("--operator-allowed-signers", type=Path, required=True)
                if name == "attest-installed":
                    cmd.add_argument("--operator-key", type=Path, required=True)
    args = parser.parse_args()
    try:
        data = request(args.base, args.candidate, args.details)
        if args.command == "create":
            if _git("rev-parse", "HEAD").strip().decode() != args.candidate:
                raise ValueError("candidate must be the checked-out HEAD")
            if _git("status", "--porcelain=v1", "-z", "--untracked-files=all", "--ignore-submodules=none"):
                raise ValueError("candidate checkout is dirty")
            root = Path(_git("rev-parse", "--show-toplevel").decode().removesuffix("\n"))
            parent = args.record.parent.resolve(strict=True)
            if any(folder.samefile(root) for folder in (parent, *parent.parents)):
                raise ValueError("write the request outside the checkout")
            with args.record.open("xb") as stream:
                stream.write(data)
        elif _read(args.record, MAX_REQUEST) != data:
            raise ValueError("stale or mismatched change request")
        if args.command in review_commands:
            root = Path(_git("rev-parse", "--show-toplevel").decode().removesuffix("\n"))
            statement, files, inputs = _review_statement(args, root, data)
            data = _canonical(statement)
            if args.command == "statement":
                sys.stdout.buffer.write(data)
                return
            keys = _verify_reviews(args, root, data)
            if args.command in ("verify-installed", *observations):
                # Preflight requires the stopped tree and the examiner's saved reply.
                # Historical checks derive the file count from the reviewed manifest.
                if args.command in INSPECT:
                    count = kit_manifest.verify_installed(args.installed, files, args.owner_uid)
                else:
                    count = sum(len(part) for part in files.values())
                result = dict(format="safevote-installed-2", files=count,
                              policy=kit_manifest.INSTALL_POLICY, owner_uid=args.owner_uid,
                              manifest_sha256=statement["baseline"]["manifest_sha256"],
                              statement_sha256=hashlib.sha256(data).hexdigest())
                if args.command == "verify-installed":
                    sys.stdout.buffer.write(_canonical(result))
                else:
                    _observation(args, root, result, statement, keys, inputs)
                return
        print(hashlib.sha256(data).hexdigest())
    except (ValueError, OSError, RuntimeError) as error:
        parser.error(str(error))


if __name__ == "__main__":
    main()
