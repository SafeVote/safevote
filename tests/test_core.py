"""Format 2 native ABI tests and separate reference-model checks through the Lean CLI."""
import base64
import ctypes as c
import hmac
import json
import os
import random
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
REFERENCE = ROOT / ".lake/build/bin/safevote-reference"
ARCHIVE = ROOT / ".lake/build/bin/safevote-archive"
REHEARSAL = ROOT / "examples/sv2/rehearsal"
EXAMPLE = (ROOT / "tests/fixtures/tally.json").read_bytes()
EXPECTED = json.loads((ROOT / "tests/fixtures/tally.expected.json").read_bytes())


def sample():
    return json.loads(EXAMPLE)


class ReferenceCliTests(unittest.TestCase):
    """Historical examples and hosted box operations have separate readers."""

    def cli_bytes(self, data, binary=ARCHIVE):
        run = subprocess.run([binary], input=data, capture_output=True)
        response = json.loads(run.stdout)
        self.assertEqual(run.returncode, 0 if response["ok"] else 1)
        return response

    def cli(self, request):
        return self.cli_bytes(json.dumps(request).encode("utf-8"))

    def test_diagnostics_are_separate(self):
        for args in (["cbor", "lines"], ["log"], ["ballot-header"]):
            for binary in (CLI, REFERENCE):
                with self.subTest(binary=binary.name, args=args):
                    result = subprocess.run([binary, *args], input=b"", capture_output=True)
                    self.assertEqual(result.returncode, 1)
                    if binary == CLI:
                        self.assertEqual(result.stdout, b"refuse invalid-arguments\n")
                    else:
                        self.assertEqual(json.loads(result.stdout)["error"], "invalid-arguments")
        for args in ([], ["private-box"], ["recount", "00" * 32], ["verify-tally"]):
            with self.subTest(args=args):
                result = subprocess.run([CLI.with_name("safevote-diagnostics"), *args],
                                        input=b"", capture_output=True)
                self.assertEqual(result.returncode, 1)
                self.assertEqual(result.stdout, b"refuse invalid-arguments\n")

    def test_research_models_are_not_hosted(self):
        refused = {"version": 1, "ok": False, "error": "unknown-operation"}
        for name in ("tally", "helios-product", "eg-context", "remote-last-authorized-model"):
            with self.subTest(operation=name):
                request = json.dumps(["safevote-1", name, [], []]).encode()
                self.assertEqual(self.cli_bytes(request, REFERENCE), refused)
        for name in ("box-config", "box-envelope", "box-receipt"):
            with self.subTest(operation=name):
                self.assertEqual(self.cli(["safevote-1", name, [], []]), refused)

    def test_retired_profile_operations(self):
        for name in ("box-recount", "remote-receipt", "remote-prefix", "remote-result",
                     "remote-private-audit", "remote-prepare", "remote-challenge"):
            with self.subTest(operation=name):
                request = json.dumps(["safevote-1", name, [], []]).encode()
                for binary in (REFERENCE, ARCHIVE):
                    self.assertEqual(self.cli_bytes(request, binary),
                                     {"version": 1, "ok": False, "error": "unknown-operation"})

    def test_receipt_argument_rejected(self):
        # A harmless placeholder exercises the old route without putting a
        # real receipt into process listings. Reject it before reading a record.
        run = subprocess.run([REFERENCE, "recount", "00" * 32, "[]"], input=b"", capture_output=True)
        self.assertEqual(run.returncode, 1)
        self.assertEqual(json.loads(run.stdout),
                         {"version": 1, "ok": False, "error": "invalid-arguments"})

    def test_plaintext_example(self):
        self.assertEqual(self.cli_bytes(EXAMPLE), EXPECTED)

    def test_domain_rejections(self):
        cases = [
            ([0], "other", "unknown-version"),
            ([1], "transfer", "unknown-operation"),
            ([2, 0], "", "invalid-manifest"),
            ([2, 1], [], "invalid-manifest"),
            ([2, 1, 0, 0], "council", "invalid-manifest"),
            ([2, 1, 0, 1], "0", "invalid-manifest"),
            ([2, 1, 0, 1], "3", "invalid-manifest"),
            ([2, 1, 0, 1], "01", "invalid-decimal"),
            ([2, 1, 0, 2], [], "invalid-manifest"),
            ([2, 1, 0, 2], ["a", "a"], "invalid-manifest"),
            ([3, 1, 1], "b1", "duplicate-record"),
            ([3, 2, 1], "b1", "duplicate-record"),
            ([3, 0, 0], "other", "invalid-ballot"),
            ([3, 0, 1], "x" * 65, "invalid-ballot"),
            ([3, 0, 2], "spoiled", "invalid-disposition"),
            ([3, 0, 3], [], "invalid-ballot"),
            ([3, 0, 3, 0, 0], "council", "invalid-ballot"),
            ([3, 0, 3, 0, 1], ["ash", "elm"], "invalid-ballot"),
            ([3, 0, 3, 1, 1], ["west", "west"], "invalid-ballot"),
            ([3, 0, 3, 0, 1], ["north"], "invalid-ballot"),
            ([3, 1, 3], [["mayor", []], ["council", []], ["other", []]], "invalid-ballot"),
        ]
        for path, value, expected in cases:
            with self.subTest(path=path, value=value):
                request = sample()
                dst = request
                for index in path[:-1]:
                    dst = dst[index]
                dst[path[-1]] = value
                self.assertEqual(self.cli(request), {"version": 1, "ok": False, "error": expected})

    def test_randomized_reference_count(self):
        rng = random.Random(784)
        for _ in range(40):
            req = sample()
            contests = req[2][1]
            counts = [{option: 0 for option in options} for _, _, options in contests]
            req[3] = []
            cast = 0
            for i in range(rng.randrange(50)):
                kind = rng.choice(["cast", "challenged"])
                cast += kind == "cast"
                answers = []
                for totals, (contest, limit, options) in zip(counts, contests):
                    selected = rng.sample(options, rng.randrange(int(limit) + 1))
                    answers.append([contest, selected])
                    for s in selected:
                        totals[s] += kind == "cast"
                req[3].append(["demo", str(i), kind, answers])
            rng.shuffle(req[3])
            res = self.cli(req)["result"]
            self.assertEqual((res["cast"], res["challenged"]), (cast, len(req[3]) - cast))
            self.assertEqual([dict(c["counts"]) for c in res["contests"]], counts)

    def test_batch_size_and_empty_election(self):
        req = sample()
        req[3] = []
        self.assertEqual(self.cli(req)["result"]["cast"], 0)
        req[3] = [["demo", str(i), "cast", [["mayor", []], ["council", []]]] for i in range(1024)]
        self.assertEqual(self.cli(req)["result"]["cast"], 1024)
        req[3].append(req[3][0])
        self.assertFalse(self.cli(req)["ok"])

    def test_wire_limits(self):
        for data in [b'', b'[]x', b'{}', b'["a",]', b'["unterminated', b'"\\u0061"',
                     b'\xff', b'["a\x00b"]', b'[' * 13 + b']' * 13, b'"' + b'a' * 618 + b'"',
                     b'[1e90000]', EXAMPLE + b'[]']:
            with self.subTest(data=data[:30]):
                self.assertFalse(self.cli_bytes(data)["ok"])
        self.assertEqual(self.cli_bytes(b' ' * 1048577)["error"], "request-limit")

    def test_helios_fixture(self):
        data = json.loads((ROOT / "third_party/helios-server/helios/fixtures/legacy-data.json").read_bytes())
        election = next(row["fields"] for row in data if row["model"] == "helios.election")
        ballot = next(json.loads(row["fields"]["vote"]) for row in data if row["model"] == "helios.castvote")
        pk = json.loads(election["public_key"])
        modulus = int(pk["p"])
        tally = json.loads(election["encrypted_tally"])
        self.assertEqual(tally["num_tallied"], 1)

        def pair(choice):
            return [choice["alpha"], choice["beta"]]

        def check(xs, claim):
            return self.cli(["safevote-1", "helios-product", xs, claim])

        for i, contest in enumerate(tally["tally"]):
            for j, cell in enumerate(contest):
                ct = pair(ballot["answers"][i]["choices"][j])
                expected = pair(cell)
                self.assertTrue(check([ct], expected)["ok"])
                # A second factor exercises modular reduction using Python as the oracle.
                second = [str(pow(int(pk["g"]), k, modulus)) for k in (7, 11)]
                combined = [str(int(x) * int(y) % modulus) for x, y in zip(expected, second)]
                self.assertTrue(check([ct, second], combined)["ok"])
                self.assertEqual(check([ct, second], expected)["error"], "product-mismatch")
        self.assertTrue(check([], ["1", "1"])["ok"])
        for value in ["0", str(modulus), str(modulus - 1)]:
            self.assertEqual(check([[value, "1"]], [value, "1"])["error"], "invalid-group-element")
            self.assertEqual(check([], ["1", value])["error"], "invalid-group-element")
        self.assertEqual(check([], ["01", "1"])["error"], "invalid-decimal")

    def test_electionguard_context(self):
        path = ROOT / "examples/eg-context.json"
        req = json.loads(path.read_bytes())
        expected = json.loads((ROOT / "examples/eg-context.expected.json").read_bytes())
        self.assertEqual(self.cli_bytes(path.read_bytes()), expected)
        # External known answer for the standard group, five guardians, quorum three.
        self.assertEqual(req[3][0], "944286970eafdb6f347f4eb93b30d48fa3edcc89bfbaea6f5ae8f29afb05ddce")

        p, q, g = req[2][1]
        group = bytes.fromhex("".join(p) + q + "".join(g))
        key = b"v2.1.0".ljust(32, b"\0")

        def hashes(n, k, data):
            hp = hmac.digest(key, b"\0" + group + n.to_bytes(4, "big") + k.to_bytes(4, "big"), "sha256")
            hb = hmac.digest(hp, b"\x01" + len(data).to_bytes(4, "big") + data, "sha256")
            return [hp.hex(), hb.hex()]

        self.assertEqual(hashes(5, 3, bytes.fromhex("".join(req[2][4]))), req[3])
        rng = random.Random(21551)
        for size in (0, 1, 50, 51, 59, 255, 256, 257, 65536):
            # Independent HMAC oracle, including raw non-UTF8 bytes, SHA block
            # boundaries, wire chunk boundaries and the maximum manifest.
            data = rng.randbytes(size)
            n = rng.randrange(1, 2**31)
            k = rng.randrange(1, n + 1)
            chunks = [data[i:i + 256].hex() for i in range(0, size, 256)]
            req[2][2:] = [str(n), str(k), chunks]
            req[3] = hashes(n, k, data)
            with self.subTest(size=size):
                response = self.cli(req)
                self.assertTrue(response["ok"], response)
                self.assertEqual(response["result"]["baseHash"], req[3][1])

    def test_electionguard_rejects_wrong_context(self):
        cases = [
            ([2, 0], "2.0.0", "unsupported-eg-version"),
            ([2, 1, 0], [], "nonstandard-group"),
            ([2, 1, 1], "00" * 32, "nonstandard-group"),
            ([2, 1, 2], ["ff" * 256, "ff" * 256], "nonstandard-group"),
            ([2, 2], str(2**31), "invalid-quorum"),
            ([2, 3], "0", "invalid-quorum"),
            ([2, 3], "6", "invalid-quorum"),
            ([2, 3], "4", "parameter-hash-mismatch"),
            ([3, 0], "01" * 32, "parameter-hash-mismatch"),
            ([3, 1], "ff" * 32, "base-hash-mismatch"),
            ([3, 1], "01", "invalid-hex"),
            ([2, 4], ["ff00"], "base-hash-mismatch"),
            ([2, 4], ["00", "ff"], "invalid-chunk"),
            ([2, 4], [""], "invalid-chunk"),
            ([2, 4], ["ab" * 257], "invalid-chunk"),
            ([2, 4], ["00" * 256] * 256 + ["00"], "collection-limit"),
            ([2, 4], ["1"], "invalid-hex"),
            ([2, 4], ["GG"], "invalid-hex"),
        ]
        for path, value, error in cases:
            with self.subTest(path=path, error=error):
                req = json.loads((ROOT / "examples/eg-context.json").read_bytes())
                target = req
                for i in path[:-1]:
                    target = target[i]
                target[path[-1]] = value
                self.assertEqual(self.cli(req), {"version": 1, "ok": False, "error": error})

    def test_remote_last_authorized_model(self):
        req = json.loads((ROOT / "examples/remote-last-authorized.json").read_bytes())
        expected = json.loads((ROOT / "examples/remote-last-authorized.expected.json").read_bytes())
        self.assertEqual(self.cli(req), expected)
        rng = random.Random(790)
        for count in (0, 1, 2, 7, 23, 1024):
            events = [[req[2], str(rng.randrange(17)), str(i)] for i in range(count)]
            latest = {tag: ballot for _, tag, ballot in events}
            req[3] = events
            result = self.cli(req)["result"]
            self.assertEqual(result["effective"], [b for _, t, b in events if latest[t] == b])
            self.assertEqual(result["superseded"], count - len(latest))

        event = [req[2], "tag", "ballot"]
        for events, error in [
            ([event, event], "duplicate-record"),
            ([event, [req[2], "other", "ballot"]], "duplicate-record"),
            ([event, ["other-election", "tag", "other-ballot"]], "election-mismatch"),
            ([[req[2], "", "ballot"]], "invalid-remote-id"),
            ([event] * 1025, "collection-limit"),
        ]:
            req[3] = events
            self.assertEqual(self.cli(req), {"version": 1, "ok": False, "error": error})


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
sys.path.insert(0, sys.argv[1])
from safevote import SafeVote
api = SafeVote(sys.argv[2])
if sys.platform.startswith("linux"):
    mapped = Path("/proc/self/maps").read_text().splitlines()
    if not any(line.endswith(" " + sys.argv[3]) for line in mapped):
        raise RuntimeError("the relocated Lean runtime was not loaded")
sys.stdout.buffer.write(api.verify_disposition(
    "test", bytes.fromhex(sys.argv[4]), bytes.fromhex(sys.argv[5]), sys.stdin.buffer.read()))
"""
            reply = subprocess.check_output(
                [sys.executable, "-I", "-c", check, ROOT / "clients/python",
                 moved / LIB.name, (moved / runtime.name).resolve(), self.pin.hex(), self.code.hex()],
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

    def test_public_packet_arguments_and_ownership(self):
        for call in (self.api._lib.safevote_verify_tally_v1, self.api._lib.safevote_verify_disposition_v1,
                     self.api._lib.safevote_verify_definition_v1,
                     self.api._lib.safevote_verify_amended_ballot_v1,
                     self.api._lib.safevote_verify_admissions_v1,
                     self.api._lib.safevote_verify_amended_canvass_v1,
                     self.api._lib.safevote_verify_amended_tally_v1):
            with self.subTest(operation=call.__name__):
                self.check_packet_arguments(call)

    def check_packet_arguments(self, call):
        pin = bytes(32)
        maximum = 16 * 1024 * 1024
        # The pins do not consume any of the public packet's allowance.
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
        lib = self.api._lib
        call = lib.safevote_verify_disposition_v1
        args = (0, self.pin, 32, self.code, 32, self.record, len(self.record))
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
            self.assertEqual(c.string_at(out, size.value), self.disposition)
            other, n = c.c_void_p(), c.c_size_t()
            self.assertEqual(call(1, *args[1:], c.byref(other), c.byref(n)), 0)
            self.assertTrue(other.value)
            self.assertNotEqual(out.value, other.value)
            try:
                self.assertEqual(c.string_at(other, n.value), b"refuse invalid-arguments")
            finally:
                lib.safevote_free_v1(other)
            self.assertEqual(c.string_at(out, size.value), self.disposition)
        finally:
            lib.safevote_free_v1(out)


if __name__ == "__main__":
    unittest.main(verbosity=2)
