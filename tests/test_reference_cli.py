"""Historical examples and command boundaries for the Lean reference CLIs."""
import hmac
import json
import random
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
CLI = ROOT / ".lake/build/bin/safevote"
REFERENCE = ROOT / ".lake/build/bin/safevote-reference"
ARCHIVE = ROOT / ".lake/build/bin/safevote-archive"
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


if __name__ == "__main__":
    unittest.main(verbosity=2)
