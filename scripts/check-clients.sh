#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
lib="$PWD/build"
out=$(mktemp -d)
trap 'rm -rf "$out"' EXIT
suite=all
if [ "${1:-}" = --wire-tallies ]; then suite=wire-tallies; shift; fi
if [ "${1:-}" = --wire-open-tallies ]; then suite=wire-open-tallies; shift; fi
if [ "${1:-}" = --codec ]; then suite=codec; shift; fi
if [ "${1:-}" = --opening ]; then suite=opening; shift; fi
if [ "${1:-}" = --open-receipt ]; then suite=open-receipt; shift; fi
if [ "${1:-}" = --amended-receipt ]; then suite=amended-receipt; shift; fi
if [ "${1:-}" = --observer ]; then suite=observer; shift; fi
if [ "${1:-}" = --witnessed-platform ]; then suite=witnessed-platform; shift; fi
# Generate the signed files once so all five bindings see the same key change.
if [ "$suite" = all ] || [ "$suite" = observer ]; then
    mkdir "$out/observer"
    node tests/observer-fixture.ts "$out/observer"
fi
if [ "$suite" = all ] || [ "$suite" = amended-receipt ]; then
    mkdir "$out/amended-receipt"
    node tests/clients/amended-receipt.ts "$out/amended-receipt"
fi
if [ "$suite" = all ] || [ "$suite" = open-receipt ]; then
    mkdir "$out/open-receipt"
    node tests/clients/open-receipt.ts "$out/open-receipt"
fi
compare() {
    python3 - "$suite" "$client" "$out/observer" "$@" <<'PY'
import base64, json, os, struct, subprocess, sys, tempfile
from pathlib import Path

suite, client, observer, command = sys.argv[1], sys.argv[2], Path(sys.argv[3]), sys.argv[4:]
os.environ.pop("SAFEVOTE_TEST_RECORDING", None)
os.environ.pop("SAFEVOTE_TEST_EXTENSION", None)
os.environ.pop("SAFEVOTE_TEST_AMENDED_RECEIPT", None)
os.environ.pop("SAFEVOTE_TEST_RECEIPT_LOOKUP", None)
os.environ.pop("SAFEVOTE_TEST_OPEN_RECEIPT", None)
os.environ.pop("SAFEVOTE_TEST_RECEIPT_LIMITS", None)
os.environ.pop("SAFEVOTE_TEST_TALLY", None)
os.environ.pop("SAFEVOTE_TEST_OPEN_TALLY", None)
os.environ.pop("SAFEVOTE_TEST_OPEN_LIMITS", None)
os.environ.pop("SAFEVOTE_TEST_DISPOSITION", None)
os.environ.pop("SAFEVOTE_TEST_DEFINITION", None)
os.environ.pop("SAFEVOTE_TEST_ADMISSIONS", None)
os.environ.pop("SAFEVOTE_TEST_OBSERVER", None)
os.environ.pop("SAFEVOTE_TEST_OBSERVER_RECENCY", None)
os.environ.pop("SAFEVOTE_TEST_PENDING", None)
os.environ.pop("SAFEVOTE_TEST_PENDING_PAIR", None)
os.environ.pop("SAFEVOTE_TEST_PENDING_LIMITS", None)
os.environ.pop("SAFEVOTE_TEST_OPENING", None)
os.environ.pop("SAFEVOTE_TEST_AMENDED_TALLY", None)
os.environ.pop("SAFEVOTE_TEST_AMENDED_CANVASS", None)
os.environ.pop("SAFEVOTE_TEST_AMENDED_BALLOT", None)
os.environ.pop("SAFEVOTE_TEST_AGREEMENT", None)
os.environ.pop("SAFEVOTE_TEST_REVIEW", None)
os.environ.pop("SAFEVOTE_TEST_TIMES", None)
os.environ.pop("SAFEVOTE_TEST_AMENDED_AGREEMENT", None)

os.environ.pop("SAFEVOTE_TEST_LOG_ENTRY", None)
# Use the same pinned full SVT1 packets in all five adapters. The manifest
# fixes the expected result independently of the reply from this host.
if suite in ("all", "wire-tallies"):
    from hashlib import sha256
    for family, count in (("tallies", 13), ("districts", 5)):
        manifest = json.loads(Path(f"tests/fixtures/wire-{family}.json").read_bytes())
        cases = manifest["cases"]
        if len({entry["selector"] for entry in cases}) != count or len(cases) != count:
            raise SystemExit(f"{family}: incomplete or repeated selectors")
        for index, entry in enumerate(cases):
            selector = entry["selector"]
            directory = observer.parent / f"{family}-{index}"
            evidence = directory / "evidence.bin"
            if not directory.exists():
                directory.mkdir()
                data = subprocess.check_output(["node", f"tests/test_wire_{family}.ts", "--emit", selector])
                evidence.write_bytes(data)
                for key, name in (("definitionPin", "definition"), ("electionCode", "election")):
                    (directory / f"{name}.bin").write_bytes(bytes.fromhex(manifest[key]))
            digest = sha256(evidence.read_bytes()).hexdigest()
            if digest != entry["sha256"]:
                raise SystemExit(f"{family} {selector}: changed SVT1")
            reply = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                                            env={**os.environ, "SAFEVOTE_TEST_TALLY": str(directory)})
            if "refusal" in entry:
                verdict = "refuse " + entry["refusal"]
                matched = reply == verdict.encode("ascii")
            else:
                verdict = "accepted"
                matched = json.dumps(json.loads(reply), sort_keys=True) == json.dumps(entry["report"], sort_keys=True)
            if not matched:
                raise SystemExit(f"{client} {family} {selector}: expected {verdict}, got {reply!r}")
            print(f"{client} {family} {selector} {digest} {verdict}", flush=True)
    if suite == "wire-tallies":
        sys.exit(0)

if suite in ("all", "wire-open-tallies"):
    from hashlib import sha256
    fixtures = Path("tests/fixtures")
    manifest = json.loads((fixtures / "wire-open-counts/manifest.json").read_bytes())
    cases = manifest["cases"]
    if manifest["command"] != ["verify-open-tally", "test"] or len(cases) != 19 or len({c["name"] for c in cases}) != 19:
        raise SystemExit("expected 19 distinct SVU1 cases")
    replay = json.loads((fixtures / "wire-replays.json").read_bytes())
    faults = [c for c in replay["cases"] if c["args"][:2] == manifest["command"]]
    if len(faults) != 6 or len({c["id"] for c in faults}) != 6:
        raise SystemExit("expected six distinct signed open-fault cases")
    cache = observer.parent / "open-faults"
    if not cache.exists():
        cache.mkdir()
        subprocess.run(["node", "--input-type=module", "-e", """
            import {writeFileSync} from "node:fs";
            import {openFaultCases} from "./tests/wire-open-faults.ts";
            for (const c of openFaultCases()) writeFileSync(process.argv[1] + "/" + c.id, c.input);
        """, str(cache)], check=True)

    def pinned_packet(path, case):
        data = path.read_bytes()
        if len(data) != case["bytes"] or sha256(data).hexdigest() != case["sha256"] or data[:4] != b"SVU1":
            raise SystemExit(f"changed open tally packet: {path}")
        return data

    with tempfile.TemporaryDirectory() as directory:
        files = Path(directory)
        def check_open(name, data, pin, code, expected, reply_digest=None):
            (files / "evidence.bin").write_bytes(data)
            (files / "definition.bin").write_bytes(bytes.fromhex(pin))
            (files / "election.bin").write_bytes(bytes.fromhex(code))
            reply = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={
                **os.environ, "SAFEVOTE_TEST_OPEN_TALLY": directory,
                "SAFEVOTE_TEST_OPEN_LIMITS": "1" if name == "exchange" else "0"})
            if "refusal" in expected:
                verdict = "refuse " + expected["refusal"]
                matched = reply == verdict.encode("ascii")
                normalized = reply
            else:
                verdict = "accepted"
                normalized = json.dumps(json.loads(reply), sort_keys=True, separators=(",", ":")).encode()
                matched = normalized == json.dumps(expected["report"], sort_keys=True, separators=(",", ":")).encode()
            if not matched or (reply_digest and sha256(normalized + b"\n").hexdigest() != reply_digest):
                raise SystemExit(f"{client} open-tallies {name}: expected {expected}, got {reply!r}")
            print(f"{client} open-tallies {name} {sha256(data).hexdigest()} {verdict}", flush=True)

        for c in cases:
            data = pinned_packet(Path(c["packet"]), c)
            check_open(c["name"], data, c["definitionPin"], c["electionCode"], c)
        exchange = next(c for c in cases if c["name"] == "exchange")
        for c in faults:
            data = pinned_packet(cache / c["id"], c)
            # The positive elections count the same selections and write-ins.
            expected = c if "refusal" in c else {"report": exchange["report"]}
            check_open(c["id"], data, *c["args"][2:], expected, c["replySha256"])

        data = pinned_packet(Path(exchange["packet"]), exchange)
        pin, code = exchange["definitionPin"], exchange["electionCode"]
        ordinary = Path("examples/sv2/rehearsal")
        for name, packet, p, e, refusal in (
                ("swapped-pins", data, code, pin, "row.body-digest"),
                ("wrong-definition", data, "00" * 32, code, "row.body-digest"),
                ("wrong-election", data, pin, "00" * 32, "lock.code"),
                ("truncated", data[:-1], pin, code, "invalid-wire"),
                ("ordinary-svt1", (ordinary / "record.svt").read_bytes(),
                 (ordinary / "definition.txt").read_text().strip(),
                 (ordinary / "election.txt").read_text().strip(), "invalid-wire")):
            check_open(name, packet, p, e, {"refusal": refusal})
    if suite == "wire-open-tallies":
        sys.exit(0)

if suite in ("all", "witnessed-platform"):
    lines = Path("tests/fixtures/webauthn-witnessed.txt").read_bytes().splitlines()
    if len(lines) != 14:
        raise SystemExit("expected 14 fields in the witnessed platform fixture")
    pin, code, *_, tracker, good, wrong = [base64.b64decode(line, validate=True) for line in lines]
    # The signed checkpoint and single retained ballot of this fixed recording.
    accepted = json.dumps({
        "ballots": [{"parts": ["city"], "position": 8, "revision": 1, "state": 0,
                     "tracker": tracker.hex()}],
        "registrations": 1, "replacements": 1,
        "root": "27a18fa7098d627e412aa4246d7ad00d78c87d2bccf48dd098bb3046fac35822",
        "size": 9, "state": 0,
    }, sort_keys=True, separators=(",", ":")).encode()
    with tempfile.TemporaryDirectory() as directory:
        files = Path(directory)
        (files / "definition.bin").write_bytes(pin)
        (files / "election.bin").write_bytes(code)
        for name, packet, expected in (("witnessed ballot", good, accepted),
                                       ("wrong tracker", wrong, b"refuse credential.webauthn")):
            (files / "evidence.bin").write_bytes(packet)
            actual = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={
                **os.environ, "SAFEVOTE_TEST_ADMISSIONS": directory})
            if actual != expected:
                raise SystemExit(f"{client} returned a different admission reply for {name}")

    import gzip
    from hashlib import sha256
    with gzip.open("tests/fixtures/webauthn-final.txt.gz", "rb") as fixture:
        raw = fixture.read((8 << 20) + 1)
    if len(raw) > 8 << 20:
        raise SystemExit("mixed credential fixture exceeds 8 MiB")
    lines = raw.splitlines()
    if len(lines) != 15:
        raise SystemExit("expected 15 fields in the mixed credential final fixture")
    pin, code, *_, tracker, admitted, wrong, final = [base64.b64decode(line, validate=True) for line in lines]
    if len(pin) != 32 or len(code) != 32 or len(tracker) != 32 or tracker == bytes(32):
        raise SystemExit("invalid mixed credential fixture pins or tracker")
    if sha256(final).hexdigest() != "1766874ecd427caa9805e471fef670eb9c64eebfc0d072f3e6061246526bffd2":
        raise SystemExit("changed mixed credential final tally packet")
    admission_root = "6a7ba2f29a598c3162b11c9ab8a459a5ec3d5c7eed5ae9f88ed1719be986a54e"
    final_root = "5fbe0dfe96cd6960785645160081053d16f57ce0958a857deaaad292213680b8"
    canvass_root = "1c903891a38240b3494b45365f848c3ae551e14425b9a3409c1f85d1baa1db97"
    admission = {
        "ballots": [{"parts": ["city"], "position": 8, "revision": 1, "state": 0, "tracker": tracker.hex()}],
        "registrations": 1, "replacements": 1, "root": admission_root, "size": 9, "state": 0,
    }
    tally = {"root": final_root, "size": 12, "counted": 1, "canvassRoot": canvass_root,
             "votingUnknown": [], "canvassUnknown": [],
             "contests": [{"id": "city", "unknown": [], "groups": [
                 {"ballots": 1, "cells": [{"category": "voter", "unit": "ward"}], "totals": [1, 0]}]}]}
    disposition = {**tally, "ballots": [{"position": 8, "revision": 1, "counted": True, "tracker": tracker.hex()}]}
    with tempfile.TemporaryDirectory() as directory:
        files = Path(directory)
        (files / "definition.bin").write_bytes(pin)
        def check_platform(label, operation, evidence, expected, election=code, limits=False):
            (files / "election.bin").write_bytes(election)
            (files / "evidence.bin").write_bytes(evidence)
            actual = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={
                **os.environ, "SAFEVOTE_TEST_" + operation: directory,
                "SAFEVOTE_TEST_RECEIPT_LIMITS": "1" if limits else "0"})
            if isinstance(expected, str):
                matched = actual == ("refuse " + expected).encode("ascii")
            else:
                matched = json.dumps(json.loads(actual), sort_keys=True) == json.dumps(expected, sort_keys=True)
            if not matched:
                raise SystemExit(f"{client} mixed credential {label}: expected {expected}, got {actual!r}")
            print(f"{client} mixed credential {label}", flush=True)

        check_platform("admitted", "ADMISSIONS", admitted, admission)
        check_platform("wrong assertion", "ADMISSIONS", wrong, "credential.webauthn")
        check_platform("final dispositions", "DISPOSITION", final, disposition)
        check_platform("final totals", "TALLY", final, tally)
        for status, selected, revision in (("counted", tracker, 1), ("missing", bytes(32), 1),
                                           ("mismatch", tracker, 2)):
            evidence = selected + struct.pack(">I", revision) + final
            check_platform(status, "RECEIPT_LOOKUP", evidence,
                           {"root": final_root, "size": 12, "status": status, "unchecked": []},
                           limits=status == "counted")
        check_platform("wrong election", "RECEIPT_LOOKUP", tracker + struct.pack(">I", 1) + final,
                       "lock.code", election=pin)
    if suite == "witnessed-platform":
        sys.exit(0)

if suite in ("all", "codec"):
    vectors = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", """
        import { logEntryVectors } from "./tests/log-entry-vectors.ts";
        console.log(JSON.stringify(logEntryVectors()));
    """]))
    with tempfile.TemporaryDirectory() as directory:
        path = Path(directory) / "entry.cbor"
        for index, vector in enumerate(vectors):
            data = bytes.fromhex(vector["raw"])
            expected = vector["expected"]
            path.write_bytes(data)
            native = subprocess.run([".lake/build/bin/safevote", "decode-log-entry"],
                                    input=data, capture_output=True, check=False)
            reply = native.stdout.removesuffix(b"\n")
            if (native.stderr or native.stdout != reply + b"\n" or
                    native.returncode != (0 if expected["ok"] else 1) or
                    (json.loads(reply) != expected["entry"] if expected["ok"]
                     else reply != ("refuse " + expected["error"]).encode())):
                raise SystemExit(f"unexpected native answer for log entry {index}")
            actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                env={**os.environ, "SAFEVOTE_TEST_LOG_ENTRY": str(path)})
            if client == "typescript":
                if json.loads(actual) != expected:
                    raise SystemExit(f"unexpected typed log entry {index}")
            elif actual != reply:
                raise SystemExit(f"{client} returned different bytes for log entry {index}")
    if suite == "codec":
        sys.exit(0)

if suite in ("all", "open-receipt"):
    cases = sorted((observer.parent / "open-receipt").iterdir())
    if not any(case.name == "exchange-counted" for case in cases):
        raise SystemExit(f"{client}: missing counted open receipt for host boundary checks")
    for case in cases:
        expected = (case / "reply.bin").read_bytes()
        limits = case.name == "exchange-counted"
        reply = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={
            **os.environ, "SAFEVOTE_TEST_OPEN_RECEIPT": str(case),
            "SAFEVOTE_TEST_RECEIPT_LIMITS": "1" if limits else "0"})
        if reply != expected:
            raise SystemExit(f"{client} open receipt {case.name}: expected {expected!r}, got {reply!r}")
        print(f"{client} open receipt {case.name} passed", flush=True)
    if suite == "open-receipt":
        sys.exit(0)

if suite in ("all", "amended-receipt"):
    source = observer.parent / "amended-receipt"
    for case in sorted(source.iterdir()):
        reply = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={
            **os.environ, "SAFEVOTE_TEST_AMENDED_RECEIPT": str(case),
            "SAFEVOTE_TEST_PENDING_LIMITS": "1" if case.name == "selected" else "0"})
        if reply != (case / "reply.bin").read_bytes():
            raise SystemExit(f"{client} returned a different amended receipt for {case.name}")
    if suite == "amended-receipt":
        sys.exit(0)

# Authenticate a real observer bundle with an independent code. No voter packet.
if suite != "opening":
    with tempfile.TemporaryDirectory() as directory:
        files = Path(directory)
        for pin in ("definition.bin", "election.bin"):
            (files / pin).write_bytes((observer / pin).read_bytes())
        good = (observer / "original.bin").read_bytes()
        rotated = (observer / "rotated.bin").read_bytes()
        old_code = (observer / "oldCodeNewFile.bin").read_bytes()
        new_code = (observer / "newCodeOldFile.bin").read_bytes()
        wrong = bytes([good[0] ^ 1]) + good[1:]
        # The observer and the sole enrolled witness signed at 1800000009.
        # A one-second shift puts both outside an exact-instant policy.
        instant = struct.pack(">QQQ", 1800000009, 0, 0)
        later = struct.pack(">QQQ", 1800000010, 0, 0)
        for flag, packet, expected in (
                ("OBSERVER", good, b'{"check":"authenticated"}'),
                ("OBSERVER", rotated, b'{"check":"authenticated"}'),
                ("OBSERVER", old_code, b"refuse observer.identity"),
                ("OBSERVER", new_code, b"refuse observer.identity"),
                ("OBSERVER", wrong, b"refuse observer.identity"),
                ("OBSERVER", good[:39], b"refuse invalid-wire"),
                ("OBSERVER_RECENCY", instant + good, b'{"check":"recent"}'),
                ("OBSERVER_RECENCY", instant + rotated, b'{"check":"recent"}'),
                ("OBSERVER_RECENCY", instant + old_code, b"refuse observer.identity"),
                ("OBSERVER_RECENCY", instant + new_code, b"refuse observer.identity"),
                ("OBSERVER_RECENCY", later + good, b'{"check":"outside-window"}'),
                ("OBSERVER_RECENCY", instant + wrong, b"refuse observer.identity"),
                ("OBSERVER_RECENCY", instant + good[:39], b"refuse invalid-wire")):
            (files / "evidence.bin").write_bytes(packet)
            actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                env={**os.environ, "SAFEVOTE_TEST_" + flag: directory,
                     "SAFEVOTE_TEST_PENDING_LIMITS": "1" if packet in (good, instant + good) else "0"})
            if actual != expected:
                raise SystemExit(f"{client} returned a different {flag} reply")
        for case in json.loads((observer / "encodings.json").read_text()):
            (files / "definition.bin").write_bytes(bytes.fromhex(case["definition"]))
            (files / "evidence.bin").write_bytes((observer / (case["name"] + ".bin")).read_bytes())
            actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                env={**os.environ, "SAFEVOTE_TEST_OBSERVER": directory})
            if actual != ("refuse " + case["refusal"]).encode():
                raise SystemExit(f"{client} returned a different verdict for {case['name']}")
    if suite == "observer":
        sys.exit(0)

# One set of independently witnessed checkpoints across every binding.
# Keep the expected rejection codes independent of the executable under test.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { openingFixture } from "./tests/opening-fixture.ts";
        const {pin,code,empty,partial,full,missing,swapped,wrongNote} = openingFixture();
        for (const [name, value] of Object.entries({
            definition: pin, election: code, empty, partial, full, missing, swapped, wrongNote,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for name, refusal in (("empty", None), ("partial", None), ("full", None),
                          ("missing", "row.missing"), ("swapped", "row.body-digest"),
                          ("wrongNote", "log.root")):
        data = (files / f"{name}.bin").read_bytes()
        (files / "evidence.bin").write_bytes(data)
        expected = (("refuse " + refusal).encode() if refusal else subprocess.check_output(
            [".lake/build/bin/safevote", "verify-opening", "test", *pins], input=data).removesuffix(b"\n"))
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "SAFEVOTE_TEST_OPENING": directory})
        if actual != expected:
            raise SystemExit(f"{client} returned a different opening reply for {name}")
if suite == "opening":
    sys.exit(0)

# The same public, independently signed reissue under every binding.
# Frame bytes for the host, leaving the protocol and every verdict to Lean.
lines = Path("tests/fixtures/revision.txt").read_bytes().splitlines()
values = [base64.b64decode(line, validate=True) for line in lines]
if len(values) != 30:
    raise SystemExit("wrong public recording fixture")
def word(n):
    return struct.pack(">I", n)
def field(i):
    return word(len(values[i])) + values[i]
recording = (struct.pack(">6I", 9, 10, 6, 0, 0, 1)
             + b"".join(map(field, [0, 3, 4, 5, 6, 7, 8, *range(9, 26)]))
             + b"SVH1" + struct.pack(">3I", 1, 1, 8)
             + field(26) + field(5) + field(27) + field(28) + word(1) + field(29))
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    (files / "definition.bin").write_bytes(values[1])
    (files / "election.bin").write_bytes(values[2])
    def recorded(data, expected):
        (files / "evidence.bin").write_bytes(data)
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                env={**os.environ, "SAFEVOTE_TEST_RECORDING": directory},
                                check=True)
        if result.stdout != expected:
            raise SystemExit(f"{client} returned a different recording verdict: {result.stdout!r}")
    # Supply the independent fixture value, never a tracker extracted from a client reply.
    tracker = b"d062a2b8a0976c8ae3dcebcf4a947d9105327f06d6a507798bb2263e3d462a87"
    (files / "tracker.bin").write_bytes(bytes.fromhex(tracker.decode("ascii")))
    recorded(recording, b"recorded " + tracker +
             b" ac9da87692aac0986e3e079d55b26aaae290534928f2a61771cce1f84c9fa3d1 9")
    recorded(recording[:-1], b"refuse invalid-wire")
    # Evidence has its own 4 MiB allowance, separate from the two pins.
    # Zero entry count reaches Lean and is distinct from a transport error.
    recorded(bytes(4 * 1024 * 1024), b"refuse log.inclusion")
    (files / "election.bin").write_bytes(values[1])
    recorded(recording, b"refuse lock.code")
    (files / "election.bin").write_bytes(values[2])
    (files / "definition.bin").write_bytes(values[2])
    recorded(recording, b"refuse row.body-digest")

# Two independently replayed views of one election and an authentic fork.
lines = Path("tests/fixtures/views.txt").read_bytes().splitlines()
values = [base64.b64decode(line, validate=True) for line in lines]
if len(values) != 35:
    raise SystemExit("wrong signed views fixture")
prefix = (struct.pack(">6I", 7, 8, 6, 0, 0, 1)
          + b"".join(map(field, [0, 3, 4, 28, 30, 7, 27, *range(9, 17), *range(19, 25), 29])))
def extended(note, header, entry, part):
    return (struct.pack(">6I", 9, 10, 6, 0, 0, 1)
            + b"".join(map(field, [0, 3, 4, 5, note, 7, header, *range(9, 18), entry,
                                   *range(19, 25), part]))
            + b"SVH1" + struct.pack(">3I", 1, 1, 8)
            + field(26) + field(5) + field(27) + field(28) + word(1) + field(29))
later = extended(6, 8, 18, 25)
fork = extended(31, 33, 32, 34)
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    (files / "definition.bin").write_bytes(values[1])
    (files / "election.bin").write_bytes(values[2])
    def extension(before, after, expected):
        (files / "earlier.bin").write_bytes(before)
        (files / "later.bin").write_bytes(after)
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                env={**os.environ, "SAFEVOTE_TEST_EXTENSION": directory},
                                check=True)
        if result.stdout != expected:
            raise SystemExit(f"{client} returned a different extension verdict: {result.stdout!r}")
    extension(prefix, later,
              b"consistent 39ad6748225d26af391eaea3a210054dd3de09105af3187c7f9b5d8cd5a7f423 8 "
              b"ecfaac6771cadee7ff5addced83423e241182e1c019f532a075062bb8d6ed55e 10")
    extension(later, prefix, b"refuse log.consistency")
    extension(later, fork, b"refuse log.consistency")
    extension(prefix, later[:-1], b"refuse invalid-wire")
    extension(bytes(4 * 1024 * 1024), bytes(4 * 1024 * 1024), b"refuse log.inclusion")

# Each binding must preserve a policy miss, a signed match, and a refusal.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { reviewFixture, clockPolicy, signedReview } from "./tests/review-fixture.ts";
        import { witnessQuorumsFixture } from "./tests/witness-quorums-fixture.ts";
        import { amendedTallyFixture } from "./tests/amended-tally-fixture.ts";
        const f = witnessQuorumsFixture(), a = amendedTallyFixture();
        const specimens = [
          {...f, policy: clockPolicy(false, 1800000023, 1, 0), left: f.valid, right: f.renewed},
          reviewFixture(), signedReview(a, true, a.valid)
        ];
        for (const [i, v] of specimens.entries()) {
          for (const [name, bytes] of Object.entries({
            definition: Buffer.from(v.pin, "hex"), election: Buffer.from(v.election, "hex"),
            policy: v.policy, left: v.left, right: v.right
          })) writeFileSync(process.argv[1] + "/" + i + "-" + name, bytes);
        }
    """, directory], check=True)
    for i, swap in [(0, False), (1, False), (2, False), (1, True)]:
        definition, election, policy, left, right = [
            (files / f"{i}-{name}").read_bytes()
            for name in ("definition", "election", "policy", "left", "right")]
        if swap:
            left, right = right, left
        for name, data in zip(("definition", "election", "policy", "left", "right"),
                              (definition, election, policy, left, right)):
            (files / (name + ".bin")).write_bytes(data)
        expected = subprocess.run([".lake/build/bin/safevote", "verify-review", "test",
            definition.hex(), election.hex(), policy.hex()], input=word(len(left)) + left + right,
            stdout=subprocess.PIPE)
        reply = expected.stdout.removesuffix(b"\n")
        if (expected.returncode != int(swap) or
                (reply != b"refuse source.signature" if swap else
                 json.loads(reply)["satisfied"] != (i != 0))):
            raise SystemExit(f"unexpected reference review for {i}, swapped={swap}")
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
            env={**os.environ, "SAFEVOTE_TEST_REVIEW": directory})
        if actual != reply:
            raise SystemExit(f"{client} returned a different review for {i}, swapped={swap}")

def check_agreement(directory, pins, operation, variable):
    files = Path(directory)
    def agreement(left, right, expected, times=False):
        (files / "left.bin").write_bytes(left)
        (files / "right.bin").write_bytes(right)
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                env={**os.environ, variable: directory,
                                     **({"SAFEVOTE_TEST_TIMES": "1"} if times else {})}, check=True)
        if result.stdout != expected:
            raise SystemExit(f"{client} returned a different agreement verdict: {result.stdout!r}")
    valid = (files / "valid.bin").read_bytes()
    report = json.loads(subprocess.check_output(
        [".lake/build/bin/safevote", operation, "test", *pins], input=valid))
    agreement(valid, valid, f"agreed {report['root']} {report['size']}".encode())
    agreement(valid, (files / "empty.bin").read_bytes(), b"refuse log.canvass-conflict")
    agreement((files / "wrongTotal.bin").read_bytes(), valid, b"refuse tally.combine")
    agreement(valid, valid[:-1], b"refuse invalid-wire")
    report_command = operation.replace("tally", "agreement-report")
    paired = len(valid).to_bytes(4, "big") + valid + valid
    times = subprocess.check_output(
        [".lake/build/bin/safevote", report_command, "test", *pins], input=paired).removesuffix(b"\n")
    agreement(valid, valid, times, times=True)
    agreement(valid, (files / "empty.bin").read_bytes(), b"refuse log.canvass-conflict", times=True)
    agreement(bytes(16 * 1024 * 1024), bytes(16 * 1024 * 1024), b"refuse invalid-wire")

# Both signed decisions and fingerprint failures must survive the binding.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { closedAmendedFixture } from "./tests/closed-amended-fixture.ts";
        const {pin,election,valid,rejected,wrongVoting} = closedAmendedFixture();
        for (const [name, value] of Object.entries({
            definition: Buffer.from(pin, "hex"), election: Buffer.from(election, "hex"),
            valid, rejected, wrongVoting,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for name in ("valid", "rejected", "wrongVoting"):
        data = (files / f"{name}.bin").read_bytes()
        (files / "evidence.bin").write_bytes(data)
        expected = (b"refuse log.fingerprint" if name == "wrongVoting" else subprocess.check_output(
            [".lake/build/bin/safevote", "verify-amended-canvass", "test", *pins], input=data).removesuffix(b"\n"))
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "SAFEVOTE_TEST_AMENDED_CANVASS": directory})
        if actual != expected:
            raise SystemExit(f"{client} returned a different canvass reply for {name}")

# Recount after a contest reorder and check signed but inconsistent alternatives.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { amendedTallyFixture } from "./tests/amended-tally-fixture.ts";
        const {pin,election,valid,empty,wrongTotal,substituted} = amendedTallyFixture();
        for (const [name, value] of Object.entries({
            definition: Buffer.from(pin, "hex"), election: Buffer.from(election, "hex"),
            valid, empty, wrongTotal, substituted,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for name in ("valid", "empty", "wrongTotal", "substituted"):
        data = (files / f"{name}.bin").read_bytes()
        (files / "evidence.bin").write_bytes(data)
        expected = (b"refuse tally.combine" if name == "wrongTotal" else
                    b"refuse proof.share" if name == "substituted" else subprocess.check_output(
            [".lake/build/bin/safevote", "verify-amended-tally", "test", *pins], input=data).removesuffix(b"\n"))
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "SAFEVOTE_TEST_AMENDED_TALLY": directory})
        if actual != expected:
            raise SystemExit(f"{client} returned a different amended tally reply for {name}")

    check_agreement(directory, pins, "verify-amended-tally", "SAFEVOTE_TEST_AMENDED_AGREEMENT")

# Require the exact ordered receipt list, including voided earlier parts.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { amendedFixture } from "./tests/amended-fixture.ts";
        const {pin,election,valid,stale,retired,skipped} = amendedFixture();
        for (const [name, value] of Object.entries({
            definition: Buffer.from(pin, "hex"), election: Buffer.from(election, "hex"),
            valid, stale, retired, skipped,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for name, refusal in (("valid", None), ("stale", "ballot.state"),
                          ("retired", "ballot.credential"), ("skipped", "ballot.revision")):
        data = (files / f"{name}.bin").read_bytes()
        (files / "evidence.bin").write_bytes(data)
        expected = (("refuse " + refusal).encode() if refusal else subprocess.check_output(
            [".lake/build/bin/safevote", "verify-admissions", "test", *pins], input=data).removesuffix(b"\n"))
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
                                         env={**os.environ, "SAFEVOTE_TEST_ADMISSIONS": directory})
        if actual != expected:
            raise SystemExit(f"{client} returned a different admissions reply for {name}")

# Synthetic inputs only. The private temporary directory is removed after this client.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    vectors = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { pendingFixture } from "./tests/pending-fixture.ts";
        const {pins, cases, pairs} = await pendingFixture();
        for (const [name, value] of Object.entries(pins))
            writeFileSync(process.argv[1] + "/" + name + ".bin", Buffer.from(value, "hex"));
        const vectors = [];
        for (const [operation, items] of [["pending", cases], ["pending-pair", pairs]]) {
            if (items.length === 0 || typeof items[0].expected === "string")
                throw Error("Missing successful pending test vector");
            for (const [n, {label, input, expected}] of items.entries()) {
                writeFileSync(process.argv[1] + "/" + vectors.length + ".bin", input, {mode: 0o600});
                vectors.push({operation, label, expected, limits: n === 0});
            }
        }
        console.log(JSON.stringify(vectors));
    """, directory]))
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for index, vector in enumerate(vectors):
        packet = files / "evidence.bin"
        (files / f"{index}.bin").replace(packet)
        op = vector["operation"]
        expected = vector["expected"]
        if isinstance(expected, str):
            reply = ("refuse " + expected).encode()
        else:
            reply = subprocess.check_output(
                [".lake/build/bin/safevote", "check-" + op, "test", *pins],
                input=packet.read_bytes()).removesuffix(b"\n")
            if json.loads(reply) != expected or len(reply) > (640 if op == "pending-pair" else 256):
                raise SystemExit(f"unexpected native {op} result")
        flag = "SAFEVOTE_TEST_" + op.upper().replace("-", "_")
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL,
            env={**os.environ, flag: directory,
                 "SAFEVOTE_TEST_PENDING_LIMITS": "1" if vector["limits"] else "0"})
        if actual != reply:
            raise SystemExit(f"{client} returned a different {op} reply for {vector['label']}")

# Match the witnessed definition report and amended recording byte for byte.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { definitionFixture } from "./tests/definition-fixture.ts";
        const {pin,election,valid,stale,recorded,staleBallot,wrongPart} = definitionFixture();
        for (const [name, value] of Object.entries({
            definition: Buffer.from(pin, "hex"), election: Buffer.from(election, "hex"),
            valid, stale, recorded, staleBallot, wrongPart,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pins = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    for op, name, refusal in (("definition", "valid", None), ("definition", "stale", "ballot.state"),
                              ("amended-ballot", "recorded", None),
                              ("amended-ballot", "staleBallot", "ballot.state"),
                              ("amended-ballot", "wrongPart", "ballot.part")):
        data = (files / f"{name}.bin").read_bytes()
        (files / "evidence.bin").write_bytes(data)
        env_key = "SAFEVOTE_TEST_" + op.upper().replace("-", "_")
        expected = (("refuse " + refusal).encode() if refusal else subprocess.check_output(
            [".lake/build/bin/safevote", "verify-" + op, "test", *pins], input=data).removesuffix(b"\n"))
        actual = subprocess.check_output(command, stdin=subprocess.DEVNULL, env={**os.environ, env_key: directory})
        if actual != expected:
            raise SystemExit(f"{client} returned a different {op} reply for {name}")

# Use one public packet writer for all five clients. The CLI tests check
# the report against independent roots and totals. Require byte parity here.
with tempfile.TemporaryDirectory() as directory:
    files = Path(directory)
    subprocess.run(["node", "--input-type=module", "-e", """
        import { writeFileSync } from "node:fs";
        import { tallyFixture } from "./tests/tally-fixture.ts";
        const {pin,election,valid,empty,wrongTotal} = tallyFixture();
        for (const [name, value] of Object.entries({
            definition: Buffer.from(pin, "hex"), election: Buffer.from(election, "hex"),
            valid, empty, wrongTotal,
        })) writeFileSync(process.argv[1] + "/" + name + ".bin", value);
    """, directory], check=True)
    pin, code = [(files / f"{name}.bin").read_bytes().hex() for name in ("definition", "election")]
    def check_sum(operation, data, expected):
        (files / "evidence.bin").write_bytes(data)
        flag = "SAFEVOTE_TEST_" + operation.upper()
        result = subprocess.run(command, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
                                env={**os.environ, flag: directory}, check=True)
        if result.stdout != expected:
            raise SystemExit(f"{client} returned a different {operation} reply")
    for operation in ("tally", "disposition"):
        for name in ("valid", "empty"):
            data = (files / f"{name}.bin").read_bytes()
            reply = subprocess.check_output([".lake/build/bin/safevote", "verify-" + operation,
                                             "test", pin, code], input=data)
            check_sum(operation, data, reply.removesuffix(b"\n"))
        check_sum(operation, (files / "wrongTotal.bin").read_bytes(), b"refuse tally.combine")
        check_sum(operation, data[:-1], b"refuse invalid-wire")
        check_sum(operation, bytes(16 * 1024 * 1024), b"refuse invalid-wire")

    check_agreement(directory, (pin, code), "verify-tally", "SAFEVOTE_TEST_AGREEMENT")

PY
}
if [ "$#" -eq 0 ]; then set -- python swift rust typescript kotlin; fi
for client in "$@"; do
    case "$client" in
        python)
            PYTHONPATH=clients/python compare python3 -c 'from safevote import SafeVote
import os,pathlib,sys
lib = next(pathlib.Path("build").resolve().glob("libsafevote.*"))
api = SafeVote(lib)
if entry := os.getenv("SAFEVOTE_TEST_LOG_ENTRY"):
    data = pathlib.Path(entry).read_bytes()
    if not data:
        try:
            api.decode_log_entry(bytes(65536))
        except ValueError:
            pass
        else:
            raise SystemExit("accepted oversized log entry")
    sys.stdout.buffer.write(api.decode_log_entry(data))
    sys.exit(0)
if review := os.getenv("SAFEVOTE_TEST_REVIEW"):
    fields = [(pathlib.Path(review) / (name + ".bin")).read_bytes()
              for name in ("definition", "election", "policy", "left", "right")]
    sys.stdout.buffer.write(api.verify_review("test", *fields))
    sys.exit(0)
amended_pair = os.getenv("SAFEVOTE_TEST_AMENDED_AGREEMENT")
agreement = amended_pair or os.getenv("SAFEVOTE_TEST_AGREEMENT")
if agreement:
    root = pathlib.Path(agreement)
    if os.getenv("SAFEVOTE_TEST_TIMES"):
        compare_pair = api.verify_amended_agreement_report if amended_pair else api.verify_agreement_report
    else:
        compare_pair = api.verify_amended_agreement if amended_pair else api.verify_agreement
    sys.stdout.buffer.write(compare_pair("test", (root / "definition.bin").read_bytes(),
        (root / "election.bin").read_bytes(), (root / "left.bin").read_bytes(),
        (root / "right.bin").read_bytes()))
    sys.exit(0)
for op in ("definition", "amended_ballot", "admissions", "observer", "observer_recency",
           "pending", "pending_pair", "opening",
           "amended_canvass", "amended_tally", "amended_receipt", "receipt_lookup", "open_receipt",
           "tally", "open_tally", "disposition"):
    folder = os.getenv("SAFEVOTE_TEST_" + op.upper())
    if folder:
        root = pathlib.Path(folder)
        operation = (api.assess_observer_history if op == "observer_recency" else
                     api.verify_observer_history if op == "observer" else
                     getattr(api, ("check_" if op.startswith("pending") else "verify_") + op))
        pin, code, packet = [(root / (name + ".bin")).read_bytes()
                             for name in ("definition", "election", "evidence")]
        if any(os.getenv(flag) == "1" for flag in ("SAFEVOTE_TEST_PENDING_LIMITS",
                                                    "SAFEVOTE_TEST_OPEN_LIMITS", "SAFEVOTE_TEST_RECEIPT_LIMITS")):
            limit = {"observer_recency": 24 + 32 + 8 + 8192 + 16777216,
                     "observer": 32 + 8 + 8192 + 16777216, "pending_pair": 76 + 3 * 16777216,
                     "pending": 72 + 2 * 16777216, "amended_receipt": 36 + 16777216,
                     "open_tally": 82 * 1024 * 1024, "open_receipt": 36 + 82 * 1024 * 1024,
                     "receipt_lookup": 36 + 16777216}[op]
            assert operation("live", pin, code, packet) == b"refuse invalid-arguments"
            assert operation("test", pin, code, bytes(limit)) == b"refuse invalid-wire"
            for a, b, data, status in ((pin[1:], code, packet, 1), (pin, code[1:], packet, 1),
                                       (pin, code, bytes(limit + 1), 2)):
                try:
                    operation("test", a, b, data)
                except ValueError as error:
                    if str(error) != f"SafeVote ABI status {status}":
                        raise
                else:
                    raise SystemExit("accepted invalid framed input")
        sys.stdout.buffer.write(operation("test", pin, code, packet))
        sys.exit(0)
extension = os.getenv("SAFEVOTE_TEST_EXTENSION")
if extension:
    root = pathlib.Path(extension)
    sys.stdout.buffer.write(api.verify_extension("test", (root / "definition.bin").read_bytes(),
        (root / "election.bin").read_bytes(), (root / "earlier.bin").read_bytes(),
        (root / "later.bin").read_bytes()))
    sys.exit(0)
recording = os.getenv("SAFEVOTE_TEST_RECORDING")
if recording:
    root = pathlib.Path(recording)
    sys.stdout.buffer.write(api.verify_my_recording("test", (root / "definition.bin").read_bytes(),
        (root / "election.bin").read_bytes(), (root / "evidence.bin").read_bytes(),
        (root / "tracker.bin").read_bytes()))
    sys.exit(0)
raise SystemExit("Missing Format 2 test operation")' ;;
        swift)
            swiftc -I native -L "$lib" -lsafevote -Xlinker -rpath -Xlinker "$lib" \
                clients/swift/SafeVote.swift tests/clients/main.swift -o "$out/swift"
            compare "$out/swift" ;;
        rust)
            rustc --edition=2024 tests/clients/main.rs -L "native=$lib" \
                -C "link-arg=-Wl,-rpath,$lib" -o "$out/rust"
            compare "$out/rust" ;;
        wasm)
            [ "$suite" = amended-receipt ] || { echo "Use --amended-receipt with wasm" >&2; exit 2; }
            compare node tests/clients/main.ts --receipt-wasm ;;
        typescript)
            compare node tests/clients/main.ts "$PWD/.lake/build/bin/safevote" ;;
        kotlin)
            # Homebrew installs a private JDK without registering it system-wide.
            if [ -z "${JAVA_HOME:-}" ] && [ "$(uname -s)" = Darwin ] && command -v brew >/dev/null 2>&1; then
                jdk=$(brew --prefix openjdk 2>/dev/null || true)
                if [ -n "$jdk" ] && [ -f "$jdk/libexec/openjdk.jdk/Contents/Home/include/jni.h" ]; then
                    export JAVA_HOME="$jdk/libexec/openjdk.jdk/Contents/Home"
                fi
            fi
            : "${JAVA_HOME:?Set JAVA_HOME to a JDK with JNI headers}"
            case $(uname -s) in
                Darwin) platform=darwin; extension=dylib ;;
                Linux) platform=linux; extension=so ;;
                *) exit 1 ;;
            esac
            "${CC:-cc}" -std=c11 -shared -fPIC -I native -I "$JAVA_HOME/include" \
                -I "$JAVA_HOME/include/$platform" clients/kotlin/safevote_jni.c \
                -L "$lib" -lsafevote "-Wl,-rpath,$lib" -o "$out/libsafevote_jni.$extension"
            kotlinc clients/kotlin/SafeVote.kt tests/clients/Main.kt -include-runtime -d "$out/test.jar"
            # Permit JNI only in this test process on JDKs with the native-access flag.
            if "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED -version >/dev/null 2>&1; then
                compare "$JAVA_HOME/bin/java" --enable-native-access=ALL-UNNAMED "-Djava.library.path=$out" -jar "$out/test.jar"
            else
                compare "$JAVA_HOME/bin/java" "-Djava.library.path=$out" -jar "$out/test.jar"
            fi ;;
        *) echo "Unknown client $client" >&2; exit 2 ;;
    esac
    echo "Passed $client"
done
