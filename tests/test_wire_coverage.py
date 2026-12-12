"""Keep retained complete inputs, component checks and timed intake observations distinct."""
import contextlib
from hashlib import sha256
import io
import json
from pathlib import Path
import runpy
import tempfile
import unittest


ROOT = Path(__file__).resolve().parents[1]
CHECKER = runpy.run_path(str(ROOT / "scripts/check-wire-coverage.py"))
TALLIES = Path("tests/fixtures/wire-tallies.json")
OPEN = Path("tests/fixtures/wire-open-counts/manifest.json")
REPLAYS = Path("tests/fixtures/wire-replays.json")
TIMED = Path("tests/fixtures/wire-intake-protocol/observed.json")
REPORT = Path("docs/spec/wire-input-coverage.md")


class WireCoverageTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        # Keep large retained records in place. Only files inside these local
        # directories are replaced by the controls below.
        local = {
            Path("docs"), Path("docs/spec"), Path("tests"), Path("tests/fixtures"),
            Path("tests/fixtures/wire-open-counts"), TIMED.parent,
        }

        def mount(relative):
            directory = self.root / relative
            directory.mkdir(exist_ok=True)
            for source in (ROOT / relative).iterdir():
                child = relative / source.name
                if child in local:
                    mount(child)
                else:
                    (self.root / child).symlink_to(source, target_is_directory=source.is_dir())

        mount(Path("."))

    def replace(self, relative, text):
        file = self.root / relative
        file.unlink(missing_ok=True)
        file.write_text(text, encoding="utf-8")

    def change(self, relative, edit):
        data = json.loads((self.root / relative).read_text(encoding="utf-8"))
        edit(data)
        self.replace(relative, json.dumps(data))

    def render(self):
        return CHECKER["report"](self.root)

    def test_tally_cannot_supply_an_unknown_or_intake_only_refusal(self):
        for code in ("unregistered.test", "intake.closed", "intake.not-open"):
            with self.subTest(code=code):
                def change_code(data):
                    rejected = next(case for case in data["cases"] if "refusal" in case)
                    rejected["refusal"] = code

                self.change(TALLIES, change_code)
                with self.assertRaisesRegex(ValueError, "unexpected full-record refusal"):
                    self.render()

    def test_duplicate_selector_does_not_count_twice(self):
        self.change(TALLIES, lambda data: data["cases"].append(data["cases"][0].copy()))
        with self.assertRaisesRegex(ValueError, "duplicate selector"):
            self.render()

    def test_missing_open_packet_cannot_supply_a_full_input(self):
        def missing(data):
            rejected = next(case for case in data["cases"] if "refusal" in case)
            rejected["packet"] = "tests/fixtures/wire-open-counts/absent.svu"
        self.change(OPEN, missing)
        with self.assertRaisesRegex(FileNotFoundError, "absent.svu"):
            self.render()

    def test_wrong_packet_digest_is_not_accepted(self):
        def change_hash(data):
            rejected = next(case for case in data["cases"] if "refusal" in case)
            rejected["sha256"] = "0" * 64
        self.change(OPEN, change_hash)
        with self.assertRaisesRegex(ValueError, "invalid retained SVU1"):
            self.render()

    def test_report_records_source_and_distinguishes_intake(self):
        result = self.render()
        self.assertIn("copied-column-proof", result)
        self.assertIn("substituted-ballot", result)
        for code, trial in (("intake.not-open", "before-lock"), ("intake.closed", "after-close")):
            line = next(line for line in result.splitlines() if line.startswith(f"| `{code}` |"))
            self.assertEqual(line, f"| `{code}` | Timed observation [{trial}](../../{TIMED}) |")
        self.assertIn("2 have timed intake observations", result)

    def test_timed_intake_requires_linked_trials_and_control(self):
        original = (self.root / TIMED).read_text()
        for name, edit in (
            ("missing positive", lambda d: d["trials"].pop(1)),
            ("late arrival", lambda d: d["trials"][2].update(arrival=201)),
            ("wrong verdict", lambda d: d["trials"][0].update(refusal="intake.closed")),
            ("missing later lock", lambda d: d["files"].pop("lock.svd")),
            ("changed refused log", lambda d: d["trials"][0].update(after="admitted.sva")),
            ("stale positive", lambda d: d["trials"][1].update(after="locked.sva")),
            ("wrong subject", lambda d: d["trials"][0].update(subject="f" * 64)),
            ("reused subject", lambda d: d["trials"][2].update(subject=d["trials"][1]["subject"])),
            ("wrong election", lambda d: d["pins"].update(election="f" * 64)),
            ("wrong definition", lambda d: d["pins"].update(definition="f" * 64)),
        ):
            with self.subTest(name=name):
                self.replace(TIMED, original)
                self.change(TIMED, edit)
                with self.assertRaises(ValueError):
                    self.render()

    def test_signed_refusal_alone_cannot_replace_a_timed_observation(self):
        timed_dir = self.root / TIMED.parent
        late_reply = (timed_dir / "late.reply").read_bytes()
        for name, reason in (("early.svb", "wrong observation packet"),
                             ("prelock.note", "wrong observed pre-lock checkpoint"),
                             ("early.reply", "signed reply differs from the timed refusal")):
            with self.subTest(name=name):
                original = (timed_dir / name).read_bytes()
                (timed_dir / name).unlink()
                (timed_dir / name).write_bytes(late_reply)
                with self.assertRaisesRegex(ValueError, "observation digest differs"):
                    self.render()
                self.change(TIMED, lambda d: d["files"].update({name: sha256(late_reply).hexdigest()}))
                with self.assertRaisesRegex(ValueError, reason):
                    self.render()
                (timed_dir / name).write_bytes(original)
                self.change(TIMED, lambda d: d["files"].update({name: sha256(original).hexdigest()}))

    def test_arrival_must_match_retained_reply(self):
        reply = self.root / TIMED.parent / "early.reply"
        original = reply.read_bytes()
        changed = original.replace(b"window\x80\x18\x62", b"window\x80\x18\x63", 1)
        self.assertNotEqual(original, changed)
        reply.unlink()
        reply.write_bytes(changed)
        self.change(TIMED, lambda d: d["files"].update({"early.reply": sha256(changed).hexdigest()}))
        with self.assertRaisesRegex(ValueError, "signed reply differs from the timed refusal"):
            self.render()

    def test_route_notes_keep_component_checks_separate_from_full_inputs(self):
        result = self.render()
        for code, anchor in (("suite.params", "suite-parameter-boundary"),
                             ("encoding.size", "decoder-byte-budget"),
                             ("tally.cross-check", "open-count-disagreement")):
            row = next(line for line in result.splitlines() if line.startswith(f"| `{code}` |"))
            self.assertIn("Component only", row)
            self.assertIn(f"(14-test-vectors.md#{anchor})", row)

    def test_component_case_remains_visible_without_retained_packet(self):
        def remove_input(data):
            data["cases"] = [case for case in data["cases"] if case.get("refusal") != "tally.input"]

        self.change(OPEN, remove_input)
        self.change(REPLAYS, remove_input)
        self.assertIn("| `tally.input` | Component only |", self.render())

    def test_command_specific_full_inputs(self):
        code = "amend.field"
        args = ["verify-definition", "test", "a" * 64, "b" * 64]
        row = {"id": "changed-field", "args": args, "bytes": 24, "sha256": "c" * 64,
               "refusal": code, "replySha256": sha256(f"refuse {code}\n".encode()).hexdigest()}
        control = {key: value for key, value in row.items() if key != "refusal"}
        control.update(id="unchanged-export", args=["verify-results-export", *args[1:], "2026-01-02T12:00:00Z"],
                       replySha256="d" * 64)
        def render(*rows):
            self.replace(REPLAYS, json.dumps({"revision": "e" * 64, "cases": rows}))
            return self.render()

        result = render(row, control)
        self.assertIn("[`verify-definition` / `changed-field`]", result)
        self.assertNotIn("unchanged-export", result)
        self.assertIn("| `verify-definition` | 0 | 1 |", result)
        self.assertIn("| `verify-results-export` | 1 | 0 |", result)
        self.assertIn("| Total | 1 | 1 |", result)
        with self.assertRaisesRegex(ValueError, "refusal omitted"):
            render({k: v for k, v in row.items() if k != "refusal"})
        for update in [
            {"args": ["/tmp/verify-definition", *args[1:]]},
            {"args": [args[0], "live", *args[2:]]},
            {"args": [*args, "extra"]},
            {"args": ["verify-results-export", *args[1:]]},
            {"args": ["verify-results-export", *args[1:], "2026-02-30T12:00:00Z"]},
            {"id": "not kebab"}, {"bytes": True}, {"replySha256": "d" * 64},
            {"refusal": "intake.closed"}, {"refusal": "unknown.verdict"}, {"unexpected": 1},
        ]:
            with self.subTest(update=update), self.assertRaises(ValueError):
                render({**row, **update})

    def test_command_specific_selectors_and_pins(self):
        pin, election, subject = (c * 64 for c in "abc")
        ceremony = ["verify-ceremony-stream", "test", pin]
        setup = ["prepare-enrollment", "test"]
        submit = ["check-submission", "test", pin, election]
        intake = ["verify-intake-reply", "test", pin, election]
        preset = ["verify-preset-definition", "test", pin, election]
        validate = CHECKER["replay_command"]
        for args in [setup, ceremony, submit, [*preset, subject], [*intake, "received", subject], [*intake, "refusal", subject]]:
            with self.subTest(args=args):
                self.assertEqual(validate("case", args), args[0])
        for args in [
            setup[:1], ["prepare-enrollment", "live"], [*setup, pin],
            preset, [*preset, "broken"], [*preset, subject, pin],
            ceremony[:2], [*ceremony, election], [*ceremony[:2], "G" * 64],
            ["verify-definition", "test", pin], submit[:3], [*submit, subject],
            ["check-another-operation", *submit[1:]], ["../check-submission", *submit[1:]],
            intake, [*intake, "refusal"], [*intake, "failure", subject], [*intake, "received", "a"],
        ]:
            with self.subTest(args=args), self.assertRaises(ValueError):
                validate("case", args)

    def test_cli_rejects_stale_published_report(self):
        expected = self.render()
        self.replace(REPORT, expected)
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            CHECKER["main"]([], root=self.root)
            self.replace(REPORT, expected.replace("copied-column-proof", "obsolete-selector", 1))
            with self.assertRaisesRegex(SystemExit, "Wire coverage changed"):
                CHECKER["main"]([], root=self.root)


if __name__ == "__main__":
    unittest.main()
