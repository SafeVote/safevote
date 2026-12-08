"""Independent synthetic election producer. RSA private keys live only in a temporary directory."""
import argparse
import hashlib
import json
import secrets
import subprocess
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
GROUP = json.loads((ROOT / "examples/eg-context.json").read_text())[2][1]
P, Q, G = int("".join(GROUP[0]), 16), int(GROUP[1], 16), int("".join(GROUP[2]), 16)
MANIFEST = b"Reading Room Association\nOpen the reading room on Sundays?\nNo\nYes\n"


def sha(data):
    return hashlib.sha256(data).digest()


def tag(label, *parts):
    return sha(b"SafeVote/remote-1/" + label.encode() + b"\0" + b"".join(parts))


def word(n): return n.to_bytes(4, "big")
def point(n): return n.to_bytes(512, "big")
def scalar(n): return n.to_bytes(32, "big")
def coin(): return secrets.randbelow(Q - 1) + 1
def group_wire(n): return [point(n)[:256].hex(), point(n)[256:].hex()]


def root(xs):
    if not xs: return sha(b"")
    if len(xs) == 1: return sha(b"\0" + xs[0])
    k = 1 << ((len(xs) - 1).bit_length() - 1)
    return sha(b"\1" + root(xs[:k]) + root(xs[k:]))


def path(xs, i):
    if len(xs) == 1: return []
    k = 1 << ((len(xs) - 1).bit_length() - 1)
    if i < k: return path(xs[:k], i) + [root(xs[k:]).hex()]
    return path(xs[k:], i - k) + [root(xs[:k]).hex()]


def openssl(*args, data=None):
    return subprocess.run(["openssl", *map(str, args)], input=data, capture_output=True,
                          check=True).stdout


class Election:
    def __init__(self, directory):
        self.keys = [directory / f"role-{i}.pem" for i in range(6)]
        for key in self.keys:
            openssl("genrsa", "-out", key, "2048")
        moduli = [bytes.fromhex(openssl("rsa", "-in", k, "-noout", "-modulus")
                                .decode().strip().split("=")[1]) for k in self.keys]
        self.secret = coin()
        self.key = pow(G, self.secret, P)
        self.handles = [secrets.token_bytes(32) for _ in range(2)]
        epoch, manifest = secrets.token_bytes(32), sha(MANIFEST)
        roll = tag("roll", word(len(self.handles)), *self.handles)
        self.pin = tag("config", epoch, manifest, roll, point(self.key), *moduli)
        self.config = [epoch.hex(), manifest.hex(), roll.hex(), group_wire(self.key),
                       moduli[0].hex(), moduli[1].hex(), [v.hex() for v in moduli[2:]]]

    def sign(self, index, data):
        return openssl("dgst", "-sha256", "-sign", self.keys[index], "-sigopt", "rsa_padding_mode:pss",
                       "-sigopt", "rsa_mgf1_md:sha256", "-sigopt", "rsa_pss_saltlen:32",
                       data=data).hex()

    def quorum(self, data):
        return [[str(i), self.sign(i + 2, data)] for i in range(3)]

    def ballot(self, yes):
        r, w, c, v = (coin() for _ in range(4))
        a, b = pow(G, r, P), pow(self.key, r, P) * pow(G, yes, P) % P
        other = b * pow(G, -(1 - yes), P) % P
        fake = point(pow(G, v, P) * pow(a, c, P) % P) + point(pow(self.key, v, P) * pow(other, c, P) % P)
        real = point(pow(G, w, P)) + point(pow(self.key, w, P))
        order = fake + real if yes else real + fake
        h = int.from_bytes(tag("bit", self.pin, point(self.key), point(a), point(b), order), "big")
        real_c = (h - c) % Q
        honest, simulated = [real_c, (w - real_c * r) % Q], [c, v]
        z, o = (simulated, honest) if yes else (honest, simulated)
        return [[group_wire(a), group_wire(b)], [scalar(x).hex() for x in z],
                [scalar(x).hex() for x in o]], r

    def opening(self, handle, serial, ballot, index):
        salt = secrets.token_bytes(32)
        ct, z, o = ballot
        raw = b"".join(bytes.fromhex("".join(x)) for x in ct) + bytes.fromhex("".join(z + o))
        entry = tag("submission", self.pin, salt, handle, word(serial), raw)
        auth = self.sign(0, tag("authorize", self.pin, entry))
        ack = self.sign(1, tag("receipt", self.pin, word(index), entry))
        return [handle.hex(), str(serial), salt.hex(), ballot, auth, ack], entry

    def checkpoint(self, phase, entries):
        digest = tag(phase, self.pin, word(len(entries)), root(entries))
        return [phase, str(len(entries)), root(entries).hex(), self.quorum(digest)], digest

    def result(self, close, effective, pad, yes):
        a, b = pow(G, pad, P), pow(self.key, pad, P)
        for ballot in effective:
            x, y = (int("".join(part), 16) for part in ballot[0])
            a, b = a * x % P, b * y % P
        stmt = tag("aggregate", close, word(len(effective)), point(a), point(b))
        w = coin()
        c = int.from_bytes(tag("decrypt", stmt, word(yes), point(pow(G, w, P)), point(pow(a, w, P))), "big") % Q
        v = (w - c * self.secret) % Q
        r = [str(len(effective)), [group_wire(a), group_wire(b)], str(yes), [scalar(c).hex(), scalar(v).hex()]]
        return r, self.quorum(tag("result", stmt, word(yes), scalar(c), scalar(v)))

    def build(self, votes=None):
        if votes is None:
            votes = [(self.handles[0], 2, 1), (self.handles[1], 1, 0), (self.handles[0], 1, 0)]
        rows, entries, effective = [], [], {}
        for i, (handle, n, yes) in enumerate(votes):
            ballot, _ = self.ballot(yes)
            row, entry = self.opening(handle, n, ballot, i)
            rows.append(row)
            entries.append(entry)
            if handle not in effective or effective[handle][0] < n:
                effective[handle] = (n, yes, ballot)
        cp, close = self.checkpoint("close", entries)
        snap, _ = self.checkpoint("snapshot", entries[:1])
        pad = coin()
        chosen = list(effective.values())
        result, sigs = self.result(close, [v[2] for v in chosen], pad, sum(v[1] for v in chosen))
        bodies = {"remote-result": [cp, result, sigs],
                  "remote-private-audit": [cp, result, [h.hex() for h in self.handles], rows, scalar(pad).hex()],
                  "remote-prefix": [snap, cp, [c.hex() for c in entries]]}
        if entries:
            bodies["remote-receipt"] = [["0", entries[0].hex(), rows[0][-1]], cp,
                                         [entries[0].hex(), path(entries, 0)]]
        return bodies

    def request(self, op, body):
        return ["safevote-1", op, [self.pin.hex(), self.config], body]


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path, help="new directory for synthetic evidence")
    out = parser.parse_args().output
    out.mkdir(parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory() as d:
        election = Election(Path(d))
        for op, body in election.build().items():
            (out / f"{op}.json").write_text(json.dumps(election.request(op, body), separators=(",", ":")) + "\n")
