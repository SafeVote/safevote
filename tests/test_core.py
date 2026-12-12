"""Format 2 native ABI tests."""
import base64
import ctypes as c
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "clients/python"))
from safevote import SafeVote

LIB = ROOT / "build" / ("libsafevote.dylib" if sys.platform == "darwin" else "libsafevote.so")
CLI = ROOT / ".lake/build/bin/safevote"
REHEARSAL = ROOT / "examples/sv2/rehearsal"


class CoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = SafeVote(LIB)
        cls.pin = bytes.fromhex((REHEARSAL / "definition.txt").read_text())
        cls.code = bytes.fromhex((REHEARSAL / "election.txt").read_text())
        cls.record = (REHEARSAL / "record.svt").read_bytes()
        cls.disposition = subprocess.check_output(
            [CLI, "verify-disposition", "test", cls.pin.hex(), cls.code.hex()],
            input=cls.record).removesuffix(b"\n")

    def test_decode_log_entry(self):
        lib = self.api._lib
        decode = lib.safevote_decode_log_entry_v1
        decode.argtypes = [c.c_char_p, c.c_size_t, c.POINTER(c.c_void_p), c.POINTER(c.c_size_t)]
        decode.restype = c.c_int

        def call(data, size=None):
            out, length = c.c_void_p(1), c.c_size_t(1)
            status = decode(data, len(data) if size is None else size, c.byref(out), c.byref(length))
            if status == 0:
                try:
                    return status, c.string_at(out, length.value)
                finally:
                    lib.safevote_free_v1(out)
            self.assertIsNone(out.value)
            self.assertEqual(length.value, 0)
            return status, b""

        row_id, body = bytes(range(32)), bytes(reversed(range(32)))
        # Six definite fields; version is UINT64_MAX, criticality is integer one.
        fixed = bytes.fromhex("8663783a311bffffffffffffffff015820") + row_id + bytes.fromhex("5820") + body
        for public in (bytes.fromhex("81820142cafe"),
                       bytes.fromhex("8159") + (65535 - len(fixed) - 4).to_bytes(2, "big") +
                       bytes(65535 - len(fixed) - 4)):
            status, data = call(fixed + public)
            self.assertEqual(status, 0)
            self.assertEqual(self.api.decode_log_entry(fixed + public), data)
            self.assertEqual(json.loads(data), {"rowType": "x:1", "version": "18446744073709551615",
                "critical": True, "id": row_id.hex(), "bodyDigest": body.hex(),
                "publicFieldsCbor": public.hex()})
            self.assertEqual(subprocess.check_output([CLI, "decode-log-entry"], input=fixed + public),
                             data + b"\n")
        self.assertEqual(self.api.decode_log_entry(b""), b"refuse encoding.truncated")
        with self.assertRaises(ValueError):
            self.api.decode_log_entry(bytes(65536))
        self.assertEqual(call(None, 0), (0, b"refuse encoding.truncated"))
        self.assertEqual(call(fixed + bytes(1)), (0, b"refuse encoding.shape"))
        self.assertEqual(call(fixed + bytes.fromhex("81" * 16 + "00")), (0, b"refuse encoding.depth"))
        self.assertEqual(call(bytes(65536)), (2, b""))
        self.assertEqual(call(None, 1), (1, b""))
        over = subprocess.run([CLI, "decode-log-entry"], input=bytes(65536), capture_output=True)
        self.assertEqual((over.returncode, over.stdout, over.stderr), (1, b"refuse row.oversize\n", b""))

    def test_retired_entry_points_absent(self):
        for name in ("evaluate", "evaluate_bytes", "seal_bytes"):
            self.assertFalse(hasattr(self.api, name), name)
        for name in ("safevote_eval_v1", "safevote_seal_v1",
                     "safevote_lean_eval_v1", "safevote_lean_seal_v1", "safevote_lean_limit_v1"):
            self.assertFalse(hasattr(self.api._lib, name), name)

    def test_relocated_library(self):
        # A fresh process cannot reuse the original library loaded by setUpClass.
        # Give it just the shipped pair, no toolchain or loader search paths.
        runtime = LIB.with_name("libleanshared" + LIB.suffix)
        prefix = subprocess.check_output(["lean", "--print-prefix"]).strip()
        image = LIB.read_bytes()
        for folder in (prefix, os.fsencode(ROOT)):
            self.assertNotIn(folder, image, "build path embedded in host library")
        with tempfile.TemporaryDirectory() as folder:
            moved = Path(folder, "relocated build")
            moved.mkdir()
            for source in (LIB, runtime):
                self.assertFalse(source.is_symlink())
                shutil.copyfile(source, moved / source.name)
            check = """
import sys
from pathlib import Path
root = Path(sys.argv[1])
sys.path[:0] = [str(root / "clients/python"), str(root / "tests/clients")]
from safevote import SafeVote
from loaded_pair import check_loaded_pair
api = SafeVote(sys.argv[2])
check_loaded_pair(api._lib, sys.argv[2], "safevote_verify_disposition_v1")
sys.stdout.buffer.write(api.verify_disposition(
    "test", bytes.fromhex(sys.argv[3]), bytes.fromhex(sys.argv[4]), sys.stdin.buffer.read()))
"""
            reply = subprocess.check_output(
                [sys.executable, "-I", "-c", check, ROOT, moved / LIB.name,
                 self.pin.hex(), self.code.hex()],
                cwd=folder, env={"PATH": os.defpath}, input=self.record,
            )
            self.assertEqual(reply, self.disposition)

    def test_recorded_ballot(self):
        # Same public fixture as tests/Ceremony.lean. The host protocol frames
        # each byte field but supplies the mode and both pins independently.
        lines = (ROOT / "tests/fixtures/ceremony.txt").read_bytes().splitlines()
        fields = [base64.b64decode(line, validate=True) for line in lines]
        self.assertEqual(len(fields), 26)
        pin, code = fields[1:3]
        counts = (7, 8, 6, 0, 0, 1)
        data = b"".join(n.to_bytes(4, "big") for n in counts)
        for i in (0, 5, 6, 7, 9, 24, 25, *range(10, 24), 8):
            data += len(fields[i]).to_bytes(4, "big") + fields[i]
        verify = self.api.verify_recorded
        expected = (b"recorded 41fa532a91e17469967703dfea3ad3f3210488cf0ca1b5a47f35d57f131a3979 "
                    b"456fb6790c0416722537835c51da24a93acb75e38b21135c3a1f8ba60e27e3b8 7")
        self.assertEqual(verify("test", pin, code, data), expected)
        mine = self.api.verify_my_recording
        saved = bytes.fromhex("41fa532a91e17469967703dfea3ad3f3210488cf0ca1b5a47f35d57f131a3979")
        wrong = saved[:-1] + bytes([saved[-1] ^ 1])
        self.assertEqual(mine("test", pin, code, data, saved), expected)
        self.assertEqual(mine("test", pin, code, data, wrong), b"refuse host.tracker-mismatch")
        self.assertEqual(mine("test", pin, code, data[:-1], wrong), b"refuse invalid-wire")
        for bad in (bytes(31), bytes(33)):
            with self.assertRaises(ValueError):
                mine("test", pin, code, data, bad)
        with self.assertRaises(TypeError):
            mine("test", pin, code, data, saved.hex())
        self.assertEqual(verify("live", pin, code, data), b"refuse definition.invalid")
        self.assertEqual(verify("test", code, code, data), b"refuse row.body-digest")
        self.assertEqual(verify("test", pin, pin, data), b"refuse lock.code")
        self.assertEqual(verify("test", pin, code, data[:-1]), b"refuse invalid-wire")
        self.assertEqual(verify("test", pin, code, b""), b"refuse invalid-wire")
        with self.assertRaises(ValueError):
            verify("unknown", pin, code, data)
        with self.assertRaises(TypeError):
            verify("test", pin.hex(), code, data)

    def test_recorded_arguments_and_ownership(self):
        call = self.api._lib.safevote_verify_recorded_v1
        pin = bytes(32)
        maximum = 4 * 1024 * 1024
        # Check the host's separate cap, including the boundary and embedded NULs.
        self.assertEqual(self.api.verify_recorded("test", pin, pin, bytes(maximum)),
                         b"refuse log.inclusion")
        with self.assertRaisesRegex(ValueError, "ABI status 2"):
            self.api.verify_recorded("test", pin, pin, bytes(maximum + 1))
        for mode, d, dl, e, el, body, n, expected in (
                (2, pin, 32, pin, 32, None, 0, 1),
                (0, None, 32, pin, 32, None, 0, 1),
                (0, pin, 31, pin, 32, None, 0, 1),
                (0, pin, 32, None, 32, None, 0, 1),
                (0, pin, 32, pin, 33, None, 0, 1),
                (0, pin, 32, pin, 32, None, 1, 1),
                (0, pin, 32, pin, 32, b"", c.c_size_t(-1).value, 2)):
            out, size = c.c_void_p(1), c.c_size_t(1)
            self.assertEqual(call(mode, d, dl, e, el, body, n, c.byref(out), c.byref(size)), expected)
            self.assertIsNone(out.value)
            self.assertEqual(size.value, 0)

    def test_witnessed_webauthn_admissions(self):
        vector = (ROOT / "tests/fixtures/webauthn-witnessed.txt").read_bytes().splitlines()
        self.assertEqual(len(vector), 14)
        pin, code, tracker, good, bad = (base64.b64decode(vector[i], validate=True)
                                         for i in (0, 1, 11, 12, 13))
        native = self.api._lib.safevote_verify_admissions_v1
        for packet, expected_status in ((good, 0), (bad, 1)):
            with self.subTest(expected_status=expected_status):
                cli = subprocess.run([CLI, "verify-admissions", "test", pin.hex(), code.hex()],
                                     input=packet, capture_output=True)
                self.assertEqual((cli.returncode, cli.stderr), (expected_status, b""))
                reply = self.api.verify_admissions("test", pin, code, packet)
                self.assertEqual(cli.stdout, reply + b"\n")
                out, size = c.c_void_p(), c.c_size_t()
                try:
                    self.assertEqual(native(0, pin, len(pin), code, len(code), packet, len(packet),
                                            c.byref(out), c.byref(size)), 0)
                    self.assertTrue(out.value)
                    self.assertEqual(c.string_at(out, size.value), reply)
                finally:
                    self.api._lib.safevote_free_v1(out)
                if expected_status:
                    self.assertEqual(reply, b"refuse credential.webauthn")
                else:
                    report = json.loads(reply)
                    self.assertEqual((report["size"], report["registrations"], report["replacements"]),
                                     (9, 1, 1))
                    self.assertEqual(report["ballots"], [{"position": 8, "revision": 1, "state": 0,
                                                          "tracker": tracker.hex(), "parts": ["city"]}])

    def test_tally_public_evidence(self):
        # Share the CLI's signed fixture and packet writer. No Python SVT1 encoder.
        fixture = subprocess.check_output(["node", "--input-type=module", "-e", """
            import { tallyFixture } from "./tests/tally-fixture.ts";
            const { pin, election, valid, wrongTotal, empty } = tallyFixture();
            console.log(pin, election, ...[valid, wrongTotal, empty].map(b => b.toString("base64")));
        """], cwd=ROOT)
        digest, election, valid, wrong, other = fixture.decode("ascii").split()
        pin, code = bytes.fromhex(digest), bytes.fromhex(election)
        data = base64.b64decode(valid, validate=True)
        verify = self.api.verify_tally
        reply = verify("test", pin, code, data)
        self.assertNotIn(b"\n", reply)
        self.assertNotIn(b"\x00", reply)
        self.assertEqual(subprocess.check_output(
            [CLI, "verify-tally", "test", digest, election], input=data), reply + b"\n")
        report = json.loads(reply)
        self.assertEqual(report["counted"], 2)
        self.assertEqual(report["contests"][0]["groups"][0]["totals"], [1, 1])
        invalid = base64.b64decode(wrong, validate=True)
        self.assertEqual(verify("test", pin, code, invalid), b"refuse tally.combine")
        self.assertEqual(verify("live", pin, code, data), b"refuse definition.invalid")
        self.assertEqual(verify("test", code, code, data), b"refuse row.body-digest")
        self.assertEqual(verify("test", pin, pin, data), b"refuse lock.code")
        self.assertEqual(verify("test", pin, code, data[:-1]), b"refuse invalid-wire")

        compare = self.api.verify_agreement
        agreed = f"agreed {report['root']} {report['size']}".encode("ascii")
        self.assertEqual(compare("test", pin, code, data, data), agreed)
        self.assertEqual(compare("test", pin, code, data, base64.b64decode(other, validate=True)),
                         b"refuse log.canvass-conflict")
        self.assertEqual(compare("test", pin, code, data, invalid), b"refuse tally.combine")
        self.assertEqual(compare("test", pin, code, data[:-1], data), b"refuse invalid-wire")
        self.assertEqual(compare("test", pin, code, data, data[:-1]), b"refuse invalid-wire")
        self.assertEqual(compare("live", pin, code, data, data), b"refuse definition.invalid")

    def test_disposition_public_evidence(self):
        # The two receipts were saved separately by the synthetic browser.
        pin, code, record = self.pin, self.code, self.record
        verify = self.api.verify_disposition
        reply = verify("test", pin, code, record)
        self.assertEqual(reply, self.disposition)
        report = json.loads(reply)
        self.assertEqual(report["counted"], 1)
        self.assertEqual(report["contests"][0]["groups"][0]["totals"], [0, 1])
        self.assertEqual(report["ballots"], [
            {"position": pos, "revision": rev, "counted": rev == 2,
             "tracker": json.loads((REHEARSAL / f"receipt-{rev}.json").read_bytes())["tracker"]}
            for rev, pos in ((1, 7), (2, 9))])
        self.assertEqual(verify("live", pin, code, record), b"refuse invalid-arguments")
        self.assertEqual(verify("test", code, code, record), b"refuse row.body-digest")
        self.assertEqual(verify("test", pin, pin, record), b"refuse lock.code")
        self.assertEqual(verify("test", pin, code, record[:-1]), b"refuse invalid-wire")
        with self.assertRaises(TypeError):
            verify("test", pin.hex(), code, record)

    def test_check_pending(self):
        # The signed replacement fixture includes both the saved checkpoint
        # and the next history. Share the CLI test's private packet writer.
        fields = subprocess.check_output(["node", "--input-type=module", "-e", """
            import { draftFixture } from "./tests/draft-fixture.ts";
            import { pendingInput } from "./tests/pending-fixture.ts";
            import { frame } from "./remote/format2/recording.ts";
            const d = draftFixture();
            const head = JSON.parse(d.presentation.toString());
            const packet = history => pendingInput(head, d.review.subarray(4, 36),
                                                    d.submission, history);
            const pair = packet(Buffer.concat([frame(d.evidence), d.changedEvidence]));
            console.log(...[d.pin, d.code, packet(d.evidence), packet(d.changedEvidence), pair]
                         .map(b => b.toString("base64")));
        """], cwd=ROOT).split()
        pin, code, pending, exact, pair = [base64.b64decode(field, validate=True) for field in fields]
        check = self.api.check_pending
        reports = {}
        # treeHash over the first 12 and 13 original amended-audit entries.
        for packet, status, resolution, size, root in (
                (pending, "pending", "unresolved", 12, "f62db870c6f27cf021665ec482f3f013c0284a6cacea0872d0eaaa1d202cc40f"),
                (exact, "exact", "seen", 13, "3d8bbc75bb971f59ca5f088e0c01b6f0e5b923fc5af0e967cb4ffa9fbae7c5ac")):
            with self.subTest(status=status):
                reply = check("test", pin, code, packet)
                reports[status] = json.loads(reply)
                self.assertEqual(reports[status], {
                    "position": 12, "revision": 2, "root": root, "size": size,
                    "status": status, "resolution": resolution,
                })
                self.assertEqual(subprocess.check_output(
                    [CLI, "check-pending", "test", pin.hex(), code.hex()], input=packet),
                    reply + b"\n")
        self.assertEqual(check("live", pin, code, exact), b"refuse invalid-arguments")
        self.assertEqual(check("test", code, code, exact), b"refuse row.body-digest")
        self.assertEqual(check("test", pin, pin, exact), b"refuse lock.code")
        wrong_tracker = exact[:36] + bytes([exact[36] ^ 1]) + exact[37:]
        self.assertEqual(check("test", pin, code, wrong_tracker), b"refuse row.id")
        self.assertEqual(check("test", pin, code, exact[:-1]), b"refuse invalid-wire")
        cap = 16 * 1024 * 1024
        too_long = exact[:68] + (cap + 1).to_bytes(4, "big") + exact[72:]
        self.assertEqual(check("test", pin, code, too_long), b"refuse limits.exceeded")
        with self.assertRaises(ValueError):
            check("unknown", pin, code, pending)
        with self.assertRaises(TypeError):
            check("test", pin, code, bytearray(pending))

        compare = self.api.check_pending_pair
        reply = compare("test", pin, code, pair)
        self.assertLessEqual(len(reply), 640)
        self.assertEqual(json.loads(reply), {
            "first": reports["pending"], "second": reports["exact"],
            "relation": "first-shorter", "firstDifference": None,
        })
        self.assertEqual(subprocess.check_output(
            [CLI, "check-pending-pair", "test", pin.hex(), code.hex()], input=pair),
            reply + b"\n")
        self.check_output_ownership(self.api._lib.safevote_check_pending_pair_v1,
                                    pin, code, pair, reply)
        self.assertEqual(compare("live", pin, code, pair), b"refuse invalid-arguments")
        self.assertEqual(compare("test", code, code, pair), b"refuse row.body-digest")
        self.assertEqual(compare("test", pin, pin, pair), b"refuse lock.code")
        self.assertEqual(compare("test", pin, code, pair[:-1]), b"refuse invalid-wire")
        with self.assertRaises(ValueError):
            compare("unknown", pin, code, pair)
        with self.assertRaises(TypeError):
            compare("test", pin, code, bytearray(pair))

    def test_observer_arguments_and_ownership(self):
        self.check_packet_arguments(self.api._lib.safevote_verify_observer_history_v1,
                                    maximum=32 + 8 + 8192 + 16 * 1024 * 1024)

    def test_observer_recency_arguments_and_ownership(self):
        self.check_packet_arguments(self.api._lib.safevote_assess_observer_history_v1,
                                    maximum=24 + 32 + 8 + 8192 + 16 * 1024 * 1024)
        assess = self.api.assess_observer_history
        self.assertEqual(assess("live", self.pin, self.code, b""), b"refuse invalid-arguments")
        with self.assertRaises(ValueError):
            assess("unknown", self.pin, self.code, b"")
        with self.assertRaises(TypeError):
            assess("test", self.pin, self.code, bytearray())

    def test_pending_arguments_and_ownership(self):
        # Excludes the two independent pins. The saved head, tracker and
        # length word add 72 bytes to the two separate 16 MiB allowances.
        self.check_packet_arguments(self.api._lib.safevote_check_pending_v1,
                                    maximum=72 + 2 * 16 * 1024 * 1024)

    def test_pending_pair_arguments_and_ownership(self):
        # The second history adds one length word and another independent 16 MiB.
        self.check_packet_arguments(self.api._lib.safevote_check_pending_pair_v1,
                                    maximum=76 + 3 * 16 * 1024 * 1024)

    def test_opening_public_evidence(self):
        fixture = json.loads(subprocess.check_output(["node", "--input-type=module", "-e", """
            import { openingFixture } from "./tests/opening-fixture.ts";
            const fields = Object.entries(openingFixture()).map(([name, value]) =>
                [name, Buffer.isBuffer(value) ? value.toString("base64") : value]);
            process.stdout.write(JSON.stringify(Object.fromEntries(fields)));
        """], cwd=ROOT))

        def packet(name):
            return base64.b64decode(fixture[name], validate=True)

        pin, code = packet("pin"), packet("code")
        lib = self.api._lib
        # Exercise the C entry point directly, independently of the client wrapper.
        call = lib["safevote_verify_opening_v1"]
        call.argtypes = lib.safevote_verify_admissions_v1.argtypes
        call.restype = c.c_int
        self.check_packet_arguments(call)

        def verify(data, mode=0, definition=pin, election=code):
            out, size = c.c_void_p(), c.c_size_t()
            status = call(mode, definition, 32, election, 32, data, len(data),
                          c.byref(out), c.byref(size))
            self.assertEqual(status, 0)
            try:
                self.assertTrue(out.value)
                reply = c.string_at(out, size.value)
                self.assertNotIn(b"\n", reply)
                self.assertNotIn(b"\x00", reply)
                return reply
            finally:
                lib.safevote_free_v1(out)

        for name, size, guardians, quorum in (("empty", 7, [], False),
                                              ("partial", 8, [1], False),
                                              ("full", 10, [1, 2], True)):
            with self.subTest(snapshot=name):
                evidence = packet(name)
                reply = verify(evidence)
                self.assertEqual(subprocess.check_output(
                    [CLI, "verify-opening", "test", pin.hex(), code.hex()], input=evidence),
                    reply + b"\n")
                report = json.loads(reply)
                self.assertEqual(report, {
                    "root": fixture[name + "Root"], "size": size, "guardians": guardians,
                    "threshold": 2, "quorum": quorum,
                    "zeroReports": [{"position": 8, "size": 8}] if name == "full" else [],
                })
                self.assertIs(report["quorum"], quorum)

        full = packet("full")
        for malformed in (full[:-1], full + b"\0", packet("admissions")):
            self.assertEqual(verify(malformed), b"refuse invalid-wire")
        for name, refusal in (("missing", b"refuse row.missing"),
                              ("extra", b"refuse encoding.shape"),
                              ("swapped", b"refuse row.body-digest"),
                              ("wrongNote", b"refuse log.root")):
            with self.subTest(snapshot=name):
                self.assertEqual(verify(packet(name)), refusal)
        self.assertEqual(verify(full, mode=1), b"refuse definition.invalid")
        self.assertEqual(verify(full, definition=code), b"refuse row.body-digest")
        self.assertEqual(verify(full, election=pin), b"refuse lock.code")

    def test_public_packet_arguments_and_ownership(self):
        for call in (self.api._lib.safevote_verify_tally_v1, self.api._lib.safevote_verify_disposition_v1,
                     self.api._lib.safevote_verify_definition_v1,
                     self.api._lib.safevote_verify_amended_ballot_v1,
                     self.api._lib.safevote_verify_admissions_v1,
                     self.api._lib.safevote_verify_amended_canvass_v1,
                     self.api._lib.safevote_verify_amended_tally_v1):
            with self.subTest(operation=call.__name__):
                self.check_packet_arguments(call)

    def test_open_tally_arguments_and_ownership(self):
        lib = self.api._lib
        call = lib["safevote_verify_open_tally_v1"]
        call.argtypes = lib.safevote_verify_tally_v1.argtypes
        call.restype = c.c_int
        self.check_packet_arguments(call, maximum=82 * 1024 * 1024)

        exchange = ROOT / "examples/sv2/exchange"
        pin, code = map(bytes.fromhex, (exchange / "open-pins.txt").read_text().splitlines())
        packet = (exchange / "open.svu").read_bytes()
        report = subprocess.check_output(
            [CLI, "verify-open-tally", "test", pin.hex(), code.hex()],
            input=packet).removesuffix(b"\n")
        self.assertEqual(json.loads(report), {
            "counted": 2, "contests": [{"id": "city", "totals": [1, 1], "writeIns": []}],
        })
        # Hold the accepted native result across a live-mode refusal, then
        # free the two outputs independently in reverse order.
        self.check_output_ownership(call, pin, code, packet, report)
        self.assertEqual(self.api.verify_open_tally("test", pin, code, packet), report)

        # A real signed count that disagrees with the opened votes reaches
        # the semantic check using the pins for that election.
        manifest = json.loads((ROOT / "tests/fixtures/wire-open-counts/manifest.json").read_text())
        wrong = next(row for row in manifest["cases"] if row["name"] == "wrong-open-total")
        self.assertEqual(self.api.verify_open_tally(
            "test", bytes.fromhex(wrong["definitionPin"]), bytes.fromhex(wrong["electionCode"]),
            (ROOT / wrong["packet"]).read_bytes()), b"refuse tally.totals")

        # Each reader rejects the other packet before interpreting its history.
        self.assertEqual(self.api.verify_open_tally("test", self.pin, self.code, self.record),
                         b"refuse invalid-wire")
        self.assertEqual(self.api.verify_tally("test", pin, code, packet), b"refuse invalid-wire")

    def test_amended_receipt_arguments_and_ownership(self):
        call = self.api._lib.safevote_verify_amended_receipt_v1
        self.check_packet_arguments(call, 36 + 16 * 1024 * 1024)
        self.check_output_ownership(call, self.pin, self.code, bytes(36), b"refuse invalid-wire")

    def test_receipt_lookup_arguments_and_ownership(self):
        lib = self.api._lib
        call = lib["safevote_verify_receipt_lookup_v1"]
        call.argtypes = lib.safevote_verify_amended_receipt_v1.argtypes
        call.restype = c.c_int
        self.check_packet_arguments(call, maximum=36 + 16 * 1024 * 1024)

        original, replacement = [
            json.loads((REHEARSAL / f"receipt-{revision}.json").read_bytes())
            for revision in (1, 2)
        ]
        disposition = json.loads(self.disposition)

        def packet(tracker, revision):
            return bytes.fromhex(tracker) + revision.to_bytes(4, "big") + self.record

        def verify(data, pin=self.pin, code=self.code):
            return self.api._call(call, 0, pin, len(pin), code, len(code), data, len(data))

        for tracker, revision, outcome in (
                (original["tracker"], 1, "excluded"),
                (replacement["tracker"], 2, "counted"),
                (replacement["tracker"], 1, "mismatch"),
                ("00" * 32, 2, "missing")):
            with self.subTest(outcome=outcome):
                data = packet(tracker, revision)
                reply = verify(data)
                self.assertEqual(json.loads(reply), {
                    "root": disposition["root"], "size": disposition["size"],
                    "status": outcome, "unchecked": [],
                })
                if outcome == "counted":
                    cli = subprocess.check_output(
                        [CLI, "verify-receipt-lookup", "test", self.pin.hex(), self.code.hex()],
                        input=data)
                    self.assertEqual(cli, reply + b"\n")
                    self.check_output_ownership(call, self.pin, self.code, data, reply)

        counted = packet(replacement["tracker"], 2)
        self.assertEqual(verify(counted, pin=self.code), b"refuse row.body-digest")
        self.assertEqual(verify(counted, code=self.pin), b"refuse lock.code")
        for revision in (0, 257):
            self.assertEqual(verify(packet(replacement["tracker"], revision)), b"refuse invalid-wire")

    def test_open_receipt_replay_and_ownership(self):
        lib = self.api._lib
        call = lib["safevote_verify_open_receipt_v1"]
        ordinary = lib.safevote_verify_receipt_lookup_v1
        call.argtypes, call.restype = ordinary.argtypes, c.c_int
        self.check_packet_arguments(call, maximum=36 + 82 * 1024 * 1024)

        directory = ROOT / "tests/fixtures/wire-open-counts"
        cases = json.loads((directory / "manifest.json").read_bytes())["cases"]
        fixture = next(c for c in cases if c["name"] == "replacement")
        pin, code = (bytes.fromhex(fixture[key]) for key in ("definitionPin", "electionCode"))
        record = (ROOT / fixture["packet"]).read_bytes()
        # Signed ballot-header IDs at log positions 7 and 10, before and after
        # replacement. The expected root belongs to the final 21-entry checkpoint.
        original = bytes.fromhex("d15f14821ce0ba5f3b02f953634b6a5cd47a1eccf01f0a2f45256a0c15bae6dc")
        replacement = bytes.fromhex("b9578940784b6588cee50984199d70375955cd25f2515c040beaf99ece42f220")
        root = "c476a4b162d9569b8fd2ed4a338690649cab576ece20db7bcc4d3681f75a9d8b"

        def native(packet, operation=call):
            return self.api._call(operation, 0, pin, 32, code, 32, packet, len(packet))

        def cli(packet, command="verify-open-receipt"):
            return subprocess.run([CLI, command, "test", pin.hex(), code.hex()],
                                  input=packet, capture_output=True)

        for tracker, revision, status in ((original, 1, "excluded"), (replacement, 2, "counted"),
                                          (replacement, 1, "mismatch"), (bytes(32), 2, "missing")):
            with self.subTest(status=status):
                packet = tracker + revision.to_bytes(4, "big") + record
                response = native(packet)
                self.assertEqual(json.loads(response), {
                    "root": root, "size": 21, "status": status, "unchecked": [],
                })
                replay = cli(packet)
                self.assertEqual((replay.returncode, replay.stdout, replay.stderr),
                                 (0, response + b"\n", b""))
                if status == "counted":
                    self.check_output_ownership(call, pin, code, packet, response)
                    self.assertEqual(native(packet, ordinary), b"refuse invalid-wire")
                    prior = cli(packet, "verify-receipt-lookup")
                    self.assertEqual((prior.returncode, prior.stdout, prior.stderr),
                                     (1, b"refuse invalid-wire\n", b""))

        selector = replacement + (2).to_bytes(4, "big")
        # The same signed ballot appears in the closed prefix of this alternate
        # record. An incorrect signed count must still prevent a counted receipt.
        wrong_count = (directory / "wrong-open-total.svu").read_bytes()
        for data, refusal in ((selector + wrong_count, b"refuse tally.totals"),
                              (selector + self.record, b"refuse invalid-wire"),
                              (selector + record[:-1], b"refuse invalid-wire"),
                              (replacement + bytes(4) + record, b"refuse invalid-wire"),
                              (replacement + (257).to_bytes(4, "big") + record, b"refuse invalid-wire")):
            self.assertEqual(native(data), refusal)

    def check_packet_arguments(self, call, maximum=16 * 1024 * 1024):
        pin = bytes(32)
        # The pins do not consume any of the packet's allowance.
        for body, n in ((None, 0), (bytes(maximum), maximum)):
            self.assertEqual(self.api._call(call, 0, pin, 32, pin, 32, body, n),
                             b"refuse invalid-wire")
        for mode, d, dl, e, el, body, n, expected in (
                (2, pin, 32, pin, 32, None, 0, 1),
                (0, None, 32, pin, 32, None, 0, 1),
                (0, pin, 31, pin, 32, None, 0, 1),
                (0, pin, 32, None, 32, None, 0, 1),
                (0, pin, 32, pin, 33, None, 0, 1),
                (0, pin, 32, pin, 32, None, 1, 1),
                (0, pin, 32, pin, 32, b"", maximum + 1, 2),
                (0, pin, 32, pin, 32, b"", c.c_size_t(-1).value, 2)):
            out, size = c.c_void_p(1), c.c_size_t(1)
            self.assertEqual(call(mode, d, dl, e, el, body, n, c.byref(out), c.byref(size)), expected)
            self.assertIsNone(out.value)
            self.assertEqual(size.value, 0)

    def test_extension_arguments_and_ownership(self):
        pin = bytes(32)
        verify = self.api.verify_extension
        limit = 4 * 1024 * 1024
        # Both views may use the entire budget, independent of the frame and pins.
        self.assertEqual(verify("test", pin, pin, bytes(limit), bytes(limit)), b"refuse log.inclusion")
        with self.assertRaises(ValueError):
            verify("other", pin, pin, b"x", b"y")
        with self.assertRaises(TypeError):
            verify("test", pin, pin, b"x", "y")
        self.check_pair_arguments(self.api._lib.safevote_verify_extension_v1, limit)

    def test_agreement_arguments_and_ownership(self):
        pin = bytes(32)
        limit = 16 * 1024 * 1024
        packet = bytes(limit)
        self.assertEqual(self.api.verify_agreement("test", pin, pin, packet, packet),
                         b"refuse invalid-wire")
        self.check_pair_arguments(self.api._lib.safevote_verify_agreement_v1, limit)
        self.check_pair_arguments(self.api._lib.safevote_verify_agreement_report_v1, limit)
        self.check_pair_arguments(self.api._lib.safevote_verify_amended_agreement_v1, limit)
        self.check_pair_arguments(self.api._lib.safevote_verify_amended_agreement_report_v1, limit)

    def test_review_arguments(self):
        review = self.api._lib.safevote_verify_review_v1
        for width, extra in ((29, 0), (4191, 3417)):
            policy = bytes(width)
            def pair(mode, d, dl, e, el, *rest):
                return review(mode, d, dl, e, el, policy, width, *rest)
            self.check_pair_arguments(pair, 16 * 1024 * 1024 + extra)
            for data, size in ((None, width), (policy, width - 1), (policy, width + 1)):
                out, n = c.c_void_p(1), c.c_size_t(1)
                self.assertEqual(review(0, bytes(32), 32, bytes(32), 32, data, size,
                                        b"x", 1, b"y", 1, c.byref(out), c.byref(n)), 1)
                self.assertIsNone(out.value)
                self.assertEqual(n.value, 0)

    def check_pair_arguments(self, call, limit):
        pin = bytes(32)
        huge = c.c_size_t(-1).value
        for mode, d, dl, e, el, a, al, b, bl, expected in (
                (2, pin, 32, pin, 32, b"x", 1, b"y", 1, 1),
                (0, None, 32, pin, 32, b"x", 1, b"y", 1, 1),
                (0, pin, 31, pin, 32, b"x", 1, b"y", 1, 1),
                (0, pin, 32, None, 32, b"x", 1, b"y", 1, 1),
                (0, pin, 32, pin, 33, b"x", 1, b"y", 1, 1),
                (0, pin, 32, pin, 32, None, 1, b"y", 1, 1),
                (0, pin, 32, pin, 32, b"x", 1, None, 1, 1),
                (0, pin, 32, pin, 32, b"", 0, b"y", 1, 1),
                (0, pin, 32, pin, 32, b"x", 1, b"", 0, 1),
                (0, pin, 32, pin, 32, b"x", limit + 1, b"y", 1, 2),
                (0, pin, 32, pin, 32, b"x", 1, b"y", limit + 1, 2),
                (0, pin, 32, pin, 32, b"x", huge, b"y", 1, 2),
                (0, pin, 32, pin, 32, b"x", 1, b"y", huge, 2)):
            out, size = c.c_void_p(1), c.c_size_t(1)
            status = call(mode, d, dl, e, el, a, al, b, bl, c.byref(out), c.byref(size))
            self.assertEqual(status, expected)
            self.assertIsNone(out.value)
            self.assertEqual(size.value, 0)

    def test_parallel_calls(self):
        # Interleave accepted public packets with distinct logical refusals on
        # the same native library. Each reply must belong to the right caller.
        cases = [
            ("test", self.pin, self.code, self.record, self.disposition),
            ("test", self.pin, self.code, self.record[:-1], b"refuse invalid-wire"),
            ("live", self.pin, self.code, self.record, b"refuse invalid-arguments"),
            ("test", self.code, self.code, self.record, b"refuse row.body-digest"),
        ] * 4
        with ThreadPoolExecutor(max_workers=8) as pool:
            replies = list(pool.map(lambda case: self.api.verify_disposition(*case[:-1]), cases))
        self.assertEqual(replies, [case[-1] for case in cases])

    def test_disposition_output_ownership(self):
        self.check_output_ownership(self.api._lib.safevote_verify_disposition_v1,
                                    self.pin, self.code, self.record, self.disposition)

    def check_output_ownership(self, call, pin, code, packet, expected):
        lib = self.api._lib
        args = (0, pin, 32, code, 32, packet, len(packet))
        out, size = c.c_void_p(), c.c_size_t()
        for target, length in ((None, c.byref(size)), (c.byref(out), None), (None, None)):
            self.assertEqual(call(*args, target, length), 1)
        self.assertIsNone(out.value)
        self.assertEqual(size.value, 0)
        lib.safevote_free_v1(None)

        # Keep both replies alive at once, free the later one first and read
        # the earlier one again. These are byte buffers with explicit lengths.
        self.assertEqual(call(*args, c.byref(out), c.byref(size)), 0)
        try:
            self.assertTrue(out.value)
            self.assertEqual(c.string_at(out, size.value), expected)
            other, n = c.c_void_p(), c.c_size_t()
            self.assertEqual(call(1, *args[1:], c.byref(other), c.byref(n)), 0)
            self.assertTrue(other.value)
            self.assertNotEqual(out.value, other.value)
            try:
                self.assertEqual(c.string_at(other, n.value), b"refuse invalid-arguments")
            finally:
                lib.safevote_free_v1(other)
            self.assertEqual(c.string_at(out, size.value), expected)
        finally:
            lib.safevote_free_v1(out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
