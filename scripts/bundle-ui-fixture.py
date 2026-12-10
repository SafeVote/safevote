"""Embed the public group parameters for the shuffle and reference harnesses."""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
examples = root / "examples"
group = json.loads((examples / "eg-context.json").read_text())[2][1]
data = dict(p="".join(group[0]), q=group[1], g="".join(group[2]))
output = "// Generated from examples/eg-context.json by scripts/bundle-ui-fixture.py.\n" + (
    "const fixture = " + json.dumps(data, indent=2) + " as const;\n\n"
    "declare global { var SafeVoteExample: typeof fixture; }\n"
    "globalThis.SafeVoteExample = fixture;\nexport {};\n")
dest = root / "ui/web/example.ts"
if "--check" in sys.argv:
    if dest.read_text() != output:
        raise SystemExit("Stale public group parameters")
else:
    dest.parent.mkdir(exist_ok=True, parents=True)
    dest.write_text(output)
