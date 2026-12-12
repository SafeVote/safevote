"""Join retained verification inputs to the Format 2 refusal registry."""
import argparse
from collections import Counter, defaultdict
from datetime import datetime
from hashlib import sha256
import json
from pathlib import Path
import re
import runpy

ROOT = Path(__file__).resolve().parents[1]
registry = runpy.run_path(str(Path(__file__).with_name("check-wire-vectors.py")))["registry"]
REPORT = "docs/spec/wire-input-coverage.md"
INTAKE = {"intake.not-open", "intake.closed"}
TIMED_MANIFEST = "tests/fixtures/wire-intake-protocol/observed.json"
MANIFESTS = {
    "ordinary": "tests/fixtures/wire-tallies.json",
    "district": "tests/fixtures/wire-districts.json",
    "open": "tests/fixtures/wire-open-counts/manifest.json",
    "held": "tests/fixtures/held-close.json",
    "replays": "tests/fixtures/wire-replays.json",
}


def require(condition, message):
    if not condition:
        raise ValueError(message)


def unique(pairs):
    fields = dict(pairs)
    require(len(fields) == len(pairs), "duplicate JSON key")
    return fields


def fields(row, expected):
    require(isinstance(row, dict) and row.keys() == expected,
            f"expected fields {', '.join(sorted(expected))}")


def digest(value):
    require(isinstance(value, str) and re.fullmatch("[0-9a-f]{64}", value), "invalid SHA-256")
    return value


def named(rows, key):
    require(isinstance(rows, list) and rows, "empty or invalid case list")
    seen = set()
    for row in rows:
        name = row.get(key) if isinstance(row, dict) else None
        require(isinstance(name, str) and re.fullmatch(r"[a-z0-9]+(?:[ -][a-z0-9]+)*", name),
                f"malformed {key}")
        require(name not in seen, f"duplicate selector {name}")
        seen.add(name)
        yield name, row


def folder_packet(root, path):
    name = Path(path)
    require(name.suffix == ".svu" and not name.is_absolute() and ".." not in name.parts and
            (name.parent == Path("tests/fixtures/wire-open-counts") or
             name == Path("examples/sv2/exchange/open.svu")), f"invalid packet path {path}")
    return (root / name).read_bytes()


def replay_command(name, args):
    """Validate the native verifier arguments used by a retained selector."""
    if args == ["prepare-enrollment", "test"]:
        return args[0]
    require(isinstance(args, list) and len(args) >= 3 and isinstance(args[0], str)
            and (args[0] == "check-submission" or re.fullmatch(r"verify-[a-z0-9]+(?:-[a-z0-9]+)*", args[0]))
            and args[1] == "test", f"{name}: invalid verifier arguments")
    command = args[0]
    digest(args[2])
    if command == "verify-ceremony-stream":
        require(len(args) == 3, f"{name}: ceremony takes only a definition pin")
        return command
    require(len(args) >= 4, f"{name}: missing election code")
    digest(args[3])
    if command == "verify-intake-reply":
        require(len(args) == 6 and args[4] in ("received", "refusal"), f"{name}: invalid intake selector")
        digest(args[5])
    elif command in ("verify-preset-definition", "verify-preset-tally"):
        require(len(args) == 5, f"{name}: expected a separate preset pin")
        digest(args[4])
    elif re.fullmatch(r"verify-(?:witnessed-)?(?:results|cvr)-export", command):
        require(len(args) == 5 and isinstance(args[4], str) and
                re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z", args[4]),
                f"{name}: invalid export timestamp")
        datetime.strptime(args[4], "%Y-%m-%dT%H:%M:%SZ")
    else:
        require(len(args) == 4, f"{name}: unexpected verifier arity")
    return command


def timed_observations(root):
    """Index observed submissions. The timed replay authenticates the histories and replies."""
    path = root / TIMED_MANIFEST
    raw = path.read_bytes()
    data = json.loads(raw, object_pairs_hook=unique)
    fields(data, {"pins", "files", "trials"})
    fields(data["pins"], {"definition", "election"})
    for pin in data["pins"].values():
        digest(pin)
    expected = [
        ("before-lock", 98, "early.svb", "prelock.note", "prelock.note", "early.reply", "intake.not-open"),
        ("admitted", 150, "accepted.svb", "locked.sva", "admitted.sva", None, None),
        ("after-close", 202, "late.svb", "closed.svc", "closed.svc", "late.reply", "intake.closed"),
    ]
    packets = {"locked.sva": b"SVA1", "admitted.sva": b"SVA1", "closed.svc": b"SVC1",
               "lock.svd": b"SVD1", "early.svb": b"SVB1", "accepted.svb": b"SVB1", "late.svb": b"SVB1"}
    fields(data["files"], set(packets) | {"prelock.note", "early.reply", "late.reply"})
    evidence = {}
    for name, checksum in data["files"].items():
        payload = (path.parent / name).read_bytes()
        require(payload and sha256(payload).hexdigest() == digest(checksum), f"{name}: observation digest differs")
        if name in packets:
            require(payload.startswith(packets[name]), f"{name}: wrong observation packet")
        evidence[name] = payload
    require(evidence["admitted.sva"] != evidence["locked.sva"], "missing successful admission")
    lock = evidence["lock.svd"]
    def frame(packet, pos):
        start = pos + 4
        end = start + int.from_bytes(packet[pos:start], "big")
        require(start < end <= len(packet), "truncated observation frame")
        return packet[start:end], end

    definition, pos = frame(lock, 20)
    head, pos = frame(lock, pos)
    signed_lock, pos = frame(lock, pos)
    locked_note, _ = frame(lock, pos)
    definition_pin = sha256(definition).digest()
    election = bytes.fromhex(data["pins"]["election"])
    require(definition_pin.hex() == data["pins"]["definition"], "wrong observation definition pin")
    # The retained lock's signed fields begin [H_D, H_R, H_K, ...].
    require(signed_lock.startswith(b"\x84\x58\x20" + definition_pin + b"\x58\x20" + sha256(head).digest()
                                   + b"\x58\x20" + election), "wrong observation lock pins")
    size = int.from_bytes(lock[8:12], "big")
    locked_lines = locked_note.split(b"\n", 2)
    prelock_lines = evidence["prelock.note"].split(b"\n", 2)
    require(size > 1 and len(locked_lines) == len(prelock_lines) == 3 and
            prelock_lines[0] == locked_lines[0] and prelock_lines[1] == str(size - 1).encode("ascii") and
            locked_lines[1] == str(size).encode("ascii"), "wrong observed pre-lock checkpoint")
    require(isinstance(data["trials"], list) and len(data["trials"]) == len(expected),
            "incomplete timed observations")
    seen = set()
    for trial, case in zip(data["trials"], expected):
        keys = ("id", "arrival", "submission", "before", "after", "reply", "refusal")
        fields(trial, set(keys) | {"subject"})
        require(tuple(trial[k] for k in keys) == case and type(trial["arrival"]) is int,
                f"{case[0]}: wrong observation or control")
        subject = bytes.fromhex(digest(trial["subject"]))
        require(subject not in seen, "reused submission in timed observations")
        seen.add(subject)
        packet = evidence[trial["submission"]]
        entry, pos = frame(packet, 4)
        require(pos < len(packet) and entry.startswith(b"\x86\x6dballot-header\x01\x01\x58\x20" + subject),
                f"{case[0]}: subject differs from submitted ballot row")
        if trial["refusal"]:
            code = trial["refusal"].encode("ascii")
            # This capture uses location "window", no detail, and one-byte integer arguments.
            observed = (b"\x86\x58\x20" + subject + bytes([0x60 + len(code)]) + code
                        + b"\x66window\x80\x18" + bytes([trial["arrival"]]))
            require(evidence[trial["reply"]].startswith(observed),
                    f"{case[0]}: signed reply differs from the timed refusal")
    return {case[-1]: f"Timed observation [{case[0]}](../../{TIMED_MANIFEST})"
            for case in expected if case[-1]}, sha256(raw).hexdigest()


def report(root):
    spec = root / "docs/spec"
    codes = registry((spec / "12-verification.md").read_text(encoding="utf-8"))
    component_table = (spec / "refusal-vectors.md").read_text(encoding="utf-8").split(
        "## Accepted controls")[0]
    components = re.findall(r"^\| `([a-z0-9.-]+)` \| (.*?) \|$", component_table, re.M)
    require([code for code, _ in components] == codes, "component table differs from registry")
    require(INTAKE.issubset(codes), "intake codes missing from registry")
    cases = defaultdict(list)
    inventories = []
    outcomes = defaultdict(Counter)
    pins = {}

    def register(code, label, path):
        require(isinstance(code, str) and code in codes and code not in INTAKE,
                f"unexpected full-record refusal {code}")
        cases[code].append(f"[{label}](../../{path})")

    def packet_cases(group, manifest, path):
        opened = group == "open"
        header = {"command", "cases"}
        if not opened:
            header.update({"revision", "source", "sourceSha256", "derivation", "definitionPin", "electionCode"})
        fields(manifest, header)
        require(manifest["command"] == ["verify-open-tally" if opened else "verify-tally", "test"],
                f"{group}: wrong command")
        if not opened:
            source = "tests/fixtures/" + ("tally.txt" if group == "ordinary" else "districts.txt")
            require(manifest["source"] == source and
                    sha256((root / source).read_bytes()).hexdigest() == digest(manifest["sourceSha256"]),
                    f"{group}: wrong source")
            digest(manifest["revision"])
            pins["tally" if group == "ordinary" else group] = {
                "definition": digest(manifest["definitionPin"]), "election": digest(manifest["electionCode"])}
        checkpoints = set()
        for name, row in named(manifest["cases"], "name" if opened else "selector"):
            keys = {"bytes", "sha256", "report" if "report" in row else "refusal"}
            keys.update({"name", "source", "detail", "packet", "definitionPin", "electionCode"}
                        if opened else {"selector"})
            if group == "ordinary":
                keys.add("checkpointField")
            fields(row, keys)
            require(type(row["bytes"]) is int and row["bytes"] > 0, f"{name}: invalid byte length")
            expected = digest(row["sha256"])
            if opened:
                require(all(isinstance(row[key], str) and row[key].strip() for key in ("source", "detail")),
                        f"{name}: missing source or description")
                for key in ["definitionPin", "electionCode"]:
                    digest(row[key])
                packet = folder_packet(root, row["packet"])
                require(packet.startswith(b"SVU1") and len(packet) == row["bytes"] and
                        sha256(packet).hexdigest() == expected, f"{name}: invalid retained SVU1")
            if group == "ordinary":
                field = row["checkpointField"]
                require(type(field) is int and field >= 0 and field not in checkpoints,
                        f"{name}: invalid checkpoint field")
                checkpoints.add(field)
            if "report" in row:
                require(isinstance(row["report"], dict) and row["report"], f"{name}: invalid report")
            else:
                register(row["refusal"], f"{group} `{name}`", row["packet"] if opened else path)
        return f'{len(manifest["cases"])} records'

    def held_cases(manifest, path):
        fields(manifest, {"revision", "command", "derivation", "pins", "records", "pairs"})
        require(manifest["command"] == "safevote verify-held-close test PIN CODE PHASE" and
                manifest["pins"] == pins, "held-close command or pins differ")
        digest(manifest["revision"])
        records = manifest["records"]
        for name, meta in records.items():
            fields(meta, {"family", "bytes", "sha256"})
            require(meta["family"] in pins and type(meta["bytes"]) is int and
                    (meta["bytes"] == 0 if name == "absent" else meta["bytes"] > 0),
                    f"invalid held record {name}")
            digest(meta["sha256"])
        total = 0
        for name, pair in named(manifest["pairs"], "id"):
            fields(pair, {"id", "left", "right", "sha256", "checks"})
            digest(pair["sha256"])
            left, right = pair["left"], pair["right"]
            require(left in records and right in records and records[left]["family"] == records[right]["family"],
                    f"{name}: unknown or mismatched held sources")
            seen = set()
            require(isinstance(pair["checks"], list) and pair["checks"], f"{name}: missing checks")
            for check in pair["checks"]:
                require(isinstance(check, list) and len(check) == 3 and all(isinstance(v, str) for v in check),
                        f"{name}: malformed held check")
                phase, trust, verdict = check
                require((phase, trust) not in seen and trust in {"original", "wrong-definition", "wrong-code"},
                        f"{name}: duplicate check or unknown pin choice")
                seen.add((phase, trust))
                total += 1
                if (phase, trust, verdict) == ("ballot", "original", "refuse invalid-arguments"):
                    continue
                require(phase in {"voting", "canvass"}, f"{name}: invalid phase")
                if "absent" in (left, right):
                    require(verdict == "refuse invalid-wire", f"{name}: expected invalid-wire")
                elif verdict != f"matched {phase}":
                    require(verdict.startswith("refuse "), f"{name}: unknown verdict")
                    register(verdict[7:], f"held `{name}` ({phase}, {trust})", path)
        return f'{len(manifest["pairs"])} pairs, {total} checks'

    def replay_cases(manifest, path):
        fields(manifest, {"revision", "cases"})
        digest(manifest["revision"])
        refusal_digests = {sha256(f"refuse {code}\n".encode("ascii")).hexdigest(): code for code in codes}
        for name, row in named(manifest["cases"], "id"):
            require(" " not in name, f"{name}: expected kebab-case ID")
            keys = {"id", "args", "bytes", "sha256", "replySha256"}
            if "refusal" in row:
                keys.add("refusal")
            fields(row, keys)
            command = replay_command(name, row["args"])
            outcomes[command]["refused" if "refusal" in row else "accepted"] += 1
            require(type(row["bytes"]) is int and row["bytes"] > 0, f"{name}: invalid byte length")
            digest(row["sha256"])
            reply = digest(row["replySha256"])
            if "refusal" in row:
                code = row["refusal"]
                register(code, f"`{command}` / `{name}`", path)
                require(refusal_digests.get(reply) == code, f"{name}: refusal and reply digest differ")
            else:
                require(reply not in refusal_digests, f"{name}: refusal omitted")
        return f'{len(manifest["cases"])} verifier inputs'

    for group, path in MANIFESTS.items():
        raw = (root / path).read_bytes()
        manifest = json.loads(raw, object_pairs_hook=unique)
        if group == "held":
            count = held_cases(manifest, path)
        elif group == "replays":
            count = replay_cases(manifest, path)
        else:
            count = packet_cases(group, manifest, path)
        inventories.append(f'| [{group}](../../{path}) | {count} | `{sha256(raw).hexdigest()}` |')

    timed, timed_digest = timed_observations(root)
    inventories.append(f"| [timed intake](../../{TIMED_MANIFEST}) | 2 refusals, 1 admission | `{timed_digest}` |")

    lines = [
        "# Retained inputs for registered refusals", "",
        f"Of the {len(codes)} codes in [§12.1](12-verification.md#121-refusal-code-registry), "
        f"{len(cases)} have at least one full verification input and {len(timed)} have timed intake observations. "
        "Each linked selector names one case. Other causes of the same refusal may still need evidence.", "",
        "Ordinary and district cases reconstruct an SVT1 from retained fields. Open cases link to the "
        "SVU1 itself. For a held pair, use its selector, phase and pin choice together. "
        "The [replay instructions](14-test-vectors.md#ordinary-and-open-counts) include the separate pins "
        "and commands. The held runner also exercises the CLI errors `invalid-arguments` and `invalid-wire`.", "",
        "The [command replay runner](../../tests/test_wire_replays.ts) reconstructs each named input from "
        "retained signed fixtures. Use `node tests/test_wire_replays.ts --emit ID` for the exact stdin bytes "
        "and pass the arguments from the manifest to `safevote`. The [command table](#command-results) "
        "lists the checks and outcomes for each operation.", "",
        "“Component only” means the [Lean component table](refusal-vectors.md) has a case and these "
        "inventories have no matching full input. The [intake observations](14-test-vectors.md#intake-observations) "
        "retain the timed submissions, witnessed histories and signed refusals. Separate HTTP trials "
        "capture the service’s window and freeze errors.", "",
        "| Registered refusal | Retained full-input examples |", "| --- | --- |",
    ]
    for code, component in components:
        if code in INTAKE:
            evidence = timed[code]
        elif code in cases:
            evidence = ", ".join(cases[code])
        elif component == "**Missing**":
            evidence = "Missing component and full input"
        else:
            require("[`" in component, f"{code}: malformed component evidence")
            evidence = "Component only"
            if code == "suite.params":
                evidence += " · [Registry supplies the descriptor](14-test-vectors.md#suite-parameter-boundary)"
            elif code == "encoding.size":
                evidence += " · [Reader budgets](14-test-vectors.md#decoder-byte-budget)"
            elif code == "tally.cross-check":
                evidence += " · [Open count comparison](14-test-vectors.md#open-count-disagreement)"
        lines.append(f"| `{code}` | {evidence} |")
    lines += ["", "## Command results", "",
              "Each row counts [replay cases](14-test-vectors.md#replay-one-verification-command). "
              "Several inputs can exercise the same refusal code.", "",
              "| Command | Accepted | Refused |", "| --- | ---: | ---: |"]
    totals = Counter()
    for command, verdicts in sorted(outcomes.items()):
        totals.update(verdicts)
        lines.append(f"| `{command}` | {verdicts['accepted']} | {verdicts['refused']} |")
    lines.append(f"| Total | {totals['accepted']} | {totals['refused']} |")
    lines += ["", "## Input inventories", "",
              "The inventory starts from revision `83b482e3`. "
              "Regenerate it with `python3 -IB scripts/check-wire-coverage.py --write`.", "",
              "| Manifest | Inputs | Manifest SHA-256 |", "| --- | --- | --- |", *inventories]
    return "\n".join(lines) + "\n"


def main(argv=None, root=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--write", action="store_true", help="update the tracked coverage table")
    args = parser.parse_args(argv)
    root = ROOT if root is None else root
    result = report(root)
    destination = root / REPORT
    if args.write:
        destination.write_text(result, encoding="utf-8")
    elif result != destination.read_text(encoding="utf-8"):
        raise SystemExit("Wire coverage changed. Review the inputs and regenerate " + REPORT)
    print(result.splitlines()[2])


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError) as error:
        raise SystemExit(str(error)) from None
