"""Public, predictable test draws for the vector in tests/Seal.lean. Never use on a real ballot."""
import json
from pathlib import Path

BODY_SHA256 = "2366e1a4e7704339cca45615330a9fe11868951de849c12bbdbd86d0497d5bea"


def compact(value):
    return json.dumps(value, separators=(",", ":")).encode("utf8")


def synthetic_packet():
    box = Path(__file__).resolve().parents[1] / "examples/box-1"
    rows = (box / "record.ndjson").read_bytes().splitlines()
    pin = (box / "fingerprint.txt").read_text().strip()
    config = json.loads(rows[0])[1]
    voter = json.loads(rows[1])[1]
    q = 2**256 - 189
    draws = [f"{q-i:064x}" for i in range(1, 31)]
    return ["safevote-1", "box-seal", [pin, config],
            [voter, "4294967295", ["1", "2"], draws]]
