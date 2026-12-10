"""Independent inputs and known answers for ResearchModels.lean. No request protocol."""
import hmac
import json
from pathlib import Path
import random

ROOT = Path(__file__).resolve().parents[1]


def products():
    path = ROOT / "third_party/helios-server/helios/fixtures/legacy-data.json"
    rows = json.loads(path.read_bytes())
    election = next(r["fields"] for r in rows if r["model"] == "helios.election")
    vote = next(json.loads(r["fields"]["vote"]) for r in rows if r["model"] == "helios.castvote")
    key = json.loads(election["public_key"])
    p = int(key["p"])
    tally = json.loads(election["encrypted_tally"])
    if tally["num_tallied"] != 1:
        raise ValueError("Expected the pinned one-vote Helios election")

    def pair(cell):
        return [cell["alpha"], cell["beta"]]

    # The upstream tally supplies the first product. Python computes the
    # second independently, including the reduction modulo the upstream p.
    second = [str(pow(int(key["g"]), k, p)) for k in (7, 11)]
    cases = []
    for i, contest in enumerate(tally["tally"]):
        for j, cell in enumerate(contest):
            choice = pair(vote["answers"][i]["choices"][j])
            expected = pair(cell)
            combined = [str(int(x) * int(y) % p) for x, y in zip(expected, second)]
            cases.append([choice, expected, second, combined])
    return cases


def contexts():
    example = json.loads((ROOT / "examples/eg-context.json").read_bytes())
    group = [example["p"], example["q"], example["g"]]
    raw = bytes.fromhex("".join(group))
    key = b"v2.1.0".ljust(32, b"\0")

    def hashes(n, k, data):
        hp = hmac.digest(key, b"\0" + raw + n.to_bytes(4, "big") + k.to_bytes(4, "big"), "sha256")
        hb = hmac.digest(hp, b"\1" + len(data).to_bytes(4, "big") + data, "sha256")
        return [hp.hex(), hb.hex()]

    n, k = example["guardians"], example["quorum"]
    manifest = example["manifest"]
    claims = [example["parameterHash"], example["baseHash"]]
    if (example["version"], n, k) != ("2.1.0", 5, 3) or claims != hashes(n, k, bytes.fromhex(manifest)):
        raise ValueError("ElectionGuard example disagrees with the independent HMAC calculation")
    cases = [[n, k, manifest, *claims]]
    rng = random.Random(21551)
    for size in (0, 1, 50, 51, 59, 255, 256, 257, 65536):
        data = rng.randbytes(size)
        n = rng.randrange(1, 2**31)
        k = rng.randrange(1, n + 1)
        cases.append([n, k, data.hex(), *hashes(n, k, data)])
    return group, cases


def histories():
    rng = random.Random(790)
    cases = []
    for count in (0, 1, 2, 7, 23, 1024):
        tags = [str(rng.randrange(17)) for _ in range(count)]
        latest = {tag: i for i, tag in enumerate(tags)}
        cases.append([tags, [str(i) for i in sorted(latest.values())], count - len(latest)])
    return cases


if __name__ == "__main__":
    print(json.dumps([products(), *contexts(), histories()]))
