"""Exercise offline workflow references, including the pre-inspected block aliases."""

import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "scripts"))
from kit_action_workflows import references
import kit_actions


OLD = "a1" * 20
NEW = "c3" * 20


class WorkflowReferencesTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.workflows = self.root / ".github/workflows"
        self.workflows.mkdir(parents=True)

    def workflow(self, name, contents):
        (self.workflows / name).write_text(contents, encoding="utf-8")

    def steps(self, body):
        self.workflow("test.yml", "on: push\njobs:\n  build:\n    steps:\n" + body)

    def test_current_workflow_inventory(self):
        _, calls = kit_actions._plan(ROOT)
        self.assertEqual(set(calls), {
            "actions/checkout", "actions/setup-node", "actions/cache/restore",
            "actions/cache/save", "actions/upload-artifact", "actions/download-artifact",
        })

    def test_local_workflow_and_both_pinned_step_spellings(self):
        self.workflow("test.yml", "on: push\njobs:\n  check:\n    uses: ./.github/workflows/core.yaml\n")
        self.workflow("core.yaml", f"""
on:
  workflow_call:
jobs:
  first:
    steps: &build
      # uses: ignored/comment@main
      - run: |
          echo "uses: ignored/shell@v1"
      - uses: org/cache/read@{OLD} # release 1
      - name: Write
        uses: org/cache/write@{OLD}
  second:
    steps: *build
""")
        self.assertEqual(references(self.root), {"org/cache/read": OLD, "org/cache/write": OLD})

    def test_unsupported_or_unpinned_uses(self):
        for line in (
            "uses: org/action@main", "uses: org/action@v7", "uses: org/action@0123456",
            "uses: org/action@" + OLD.upper(), 'uses: "org/action@' + OLD + '"',
            "uses: org/action@\u0024{{ inputs.rev }}", "uses: docker://example.org/action",
            "uses: ./actions/local", "uses: org/repo/../action@" + OLD, "uses: *a",
            "uses: |\n          org/action@main", "uses: >\n          org/action@main",
            f'uses: org/action@{OLD}#tag', '"uses": org/action@main', "'uses': org/action@main",
            r'"\u0075ses": org/action@main', '{name: "step # label", uses: org/action@main}',
            "name: &step {uses: org/action@main}", "<<: *step", "USES: org/action@main",
        ):
            with self.subTest(line=line):
                self.steps("      - " + line + "\n")
                with self.assertRaises(ValueError):
                    references(self.root)

    def test_reject_other_yaml_structures(self):
        for body in (
            '    steps: [{name: "step # label", uses: org/action@main}]\n',
            '    "steps":\n      - uses: org/action@main\n',
            '    steps: *unknown\n',
            '    outputs: &saved\n      field: yes\n    steps: *saved\n',
            '    steps:\n      - name: "unterminated # text\n        uses: org/action@main\n',
            '    steps:\n      - run: |\n            echo ok\n          uses: org/action@main\n',
            '    steps:\n      - run: yes\n        ? uses\n        : org/action@main\n',
        ):
            with self.subTest(body=body):
                self.workflow("test.yaml", "on: push\njobs:\n  unit:\n" + body)
                with self.assertRaises(ValueError):
                    references(self.root)

    def test_conflict_on_action_or_its_repository(self):
        for action in ("org/cache/read", "org/cache/write"):
            with self.subTest(action=action):
                self.steps(f"      - uses: org/cache/read@{OLD}\n      - uses: {action}@{NEW}\n")
                with self.assertRaisesRegex(ValueError, "conflicting revisions"):
                    references(self.root)

    def test_missing_non_reusable_and_linked_local_target(self):
        target = "./.github/workflows/reused.yml"
        self.workflow("test.yml", f"on: push\njobs:\n  verify:\n    uses: {target}\n")
        with self.assertRaises(ValueError):
            references(self.root)
        self.workflow("reused.yml", "on: push\njobs:\n  job:\n    steps:\n      - run: true\n")
        with self.assertRaises(ValueError):
            references(self.root)
        self.workflow("reused.yml", "on:\n  workflow_call: false\njobs:\n  job:\n    steps:\n      - run: true\n")
        with self.assertRaises(ValueError):
            references(self.root)
        (self.workflows / "reused.yml").unlink()
        real = self.root / "external.yml"
        real.write_text("on: workflow_call\njobs:\n  any:\n    steps:\n      - run: true\n")
        (self.workflows / "reused.yml").symlink_to(real)
        with self.assertRaises(ValueError):
            references(self.root)

    def test_local_workflow_at_step_or_parent_path_refused(self):
        self.workflow("reused.yml", "on: workflow_call\njobs:\n  work:\n    steps:\n      - run: true\n")
        self.steps("      - uses: ./.github/workflows/reused.yml\n")
        with self.assertRaises(ValueError):
            references(self.root)
        self.workflow("test.yml", "on: push\njobs:\n  bad:\n    uses: ./.github/workflows/../reused.yml\n")
        with self.assertRaises(ValueError):
            references(self.root)


if __name__ == "__main__":
    unittest.main()
