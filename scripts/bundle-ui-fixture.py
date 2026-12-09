"""Embed only the public research example so the browser view works from file://."""
import json
import sys
from pathlib import Path

root = Path(__file__).resolve().parents[1]
examples = root / "examples"
group = json.loads((examples / "eg-context.json").read_text())[2][1]
def load(op):
    return json.loads((examples / "remote-v1" / f"remote-{op}.json").read_text())

receipt, result = load("receipt"), load("result")
assert receipt[2] == result[2]
data = dict(p="".join(group[0]), q=group[1], g="".join(group[2]), trust=receipt[2],
            receipt=receipt[3], result=result[3])
output = "// Generated from the public fixtures by scripts/bundle-ui-fixture.py.\n" + (
    "const fixture = " + json.dumps(data, indent=2) + " as const;\n\n"
    "declare global { var SafeVoteExample: typeof fixture; }\n"
    "globalThis.SafeVoteExample = fixture;\nexport {};\n")
dest = root / "ui/web/example.ts"
if "--check" in sys.argv:
    if dest.read_text() != output:
        raise SystemExit("Stale public UI fixture")
else:
    dest.parent.mkdir(exist_ok=True, parents=True)
    dest.write_text(output)
