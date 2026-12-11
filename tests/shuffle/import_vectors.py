"""Extract the public inputs for the two pinned Verificatum equation tests.

Usage: python3 tests/shuffle/import_vectors.py /path/to/ShuffleProofs.jl /output/dir
Reads Git objects by revision. Requires only the Python standard library.
"""
import hashlib
import io
import json
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path

REV = "5b483bea39e073f8c9ca197b155e367a6f6a000a"


def u32(n):
    return n.to_bytes(4, "big")


def leaf(data):
    return b"\x01" + u32(len(data)) + data


def node(*children):
    return b"\x00" + u32(len(children)) + b"".join(children)


def tree(raw):
    stream = io.BytesIO(raw)

    def read():
        tag = stream.read(1)
        size = int.from_bytes(stream.read(4), "big")
        if tag == b"\x00":
            return [read() for _ in range(size)]
        if tag != b"\x01":
            raise ValueError("bad ByteTree tag")
        data = stream.read(size)
        if len(data) != size:
            raise ValueError("truncated ByteTree leaf")
        return data

    value = read()
    if stream.read(1):
        raise ValueError("trailing ByteTree bytes")
    return value


def sha(data):
    return hashlib.sha256(data).digest()


def expand(seed, length):
    return b"".join(sha(seed + u32(i)) for i in range((length + 31) // 32))[:length]


def oracle(data):
    return expand(sha(u32(256) + data), 32)


def hex_tree(value):
    if isinstance(value, list):
        return [hex_tree(child) for child in value]
    return format(int.from_bytes(value, "big"), "x")


def convert(repo, name):
    def source(path):
        obj = f"{REV}:test/validation_sample/verificatum/{name}/{path}"
        return subprocess.check_output(["git", "-C", str(repo), "show", obj])

    def public(path):
        return source("dir/nizkp/default/" + path)

    xml = ET.fromstring(source("protInfo.xml"))
    version = public("version").strip()
    width = int(public("width"))
    group = xml.findtext("pgroup")
    assert xml.findtext("version").encode() == version
    assert xml.findtext("prg") == xml.findtext("rohash") == "SHA-256"
    assert xml.findtext("vbitlenro") == xml.findtext("ebitlenro") == "256"
    padding = int(xml.findtext("statdist"))
    kind, params = tree(bytes.fromhex(group.split("::")[-1]))
    assert kind == b"com.verificatum.arithm.ModPGroup"
    p, q, g = (int.from_bytes(v, "big") for v in params[:3])
    point_bytes = p.bit_length() // 8 + 1

    key = public("FullPublicKey.bt")
    cipher = public("Ciphertexts.bt")
    shuffled = public("ShuffledCiphertexts.bt")
    permutation = public("proofs/PermutationCommitment01.bt")
    announcement = public("proofs/PoSCommitment01.bt")
    responses = public("proofs/PoSReply01.bt")
    first, second = tree(key)
    assert int.from_bytes(first, "big") == g
    u = tree(permutation)
    count = len(u)
    scope = xml.findtext("sid").encode() + b"." + public("auxsid").strip()
    rho = sha(node(*(leaf(v) for v in [version, scope, u32(padding), u32(256),
                   u32(256), b"SHA-256", group.encode(), b"SHA-256"])))
    bits = p.bit_length() + padding
    chunk = (bits + 7) // 8
    stream = expand(oracle(rho + leaf(b"generators")), count * chunk)
    h = [pow(int.from_bytes(stream[i:i + chunk], "big") % (1 << bits), (p - 1) // q, p)
         for i in range(0, len(stream), chunk)]
    if width > 1:
        key = node(node(*[leaf(first)] * width), node(*[leaf(second)] * width))
    bases = node(*(leaf(v.to_bytes(point_bytes, "big")) for v in h))
    seed = oracle(rho + node(leaf(first), bases, permutation, key, cipher, shuffled))
    batch = expand(seed, count * 32)
    challenge = oracle(rho + node(leaf(seed), announcement))
    def columns(values):
        return [values] if width == 1 else values
    U, V = (columns(v) for v in tree(cipher))
    Up, Vp = (columns(v) for v in tree(shuffled))
    B, Ap, Bp, Cp, Dp, (FpU, FpV) = tree(announcement)
    kA, kB, kC, kD, kE, kF = tree(responses)
    return dict(p=f"{p:x}", q=f"{q:x}", g=f"{g:x}", y=hex_tree(second), rows=count,
                width=width, h=[f"{v:x}" for v in h],
                e=[hex_tree(batch[i:i+32]) for i in range(0, len(batch), 32)],
                v=hex_tree(challenge), U=hex_tree(U), V=hex_tree(V), Up=hex_tree(Up),
                Vp=hex_tree(Vp), u=hex_tree(u), B=hex_tree(B), Ap=hex_tree(Ap),
                Bp=hex_tree(Bp), Cp=hex_tree(Cp), Dp=hex_tree(Dp), FpU=hex_tree(columns(FpU)),
                FpV=hex_tree(columns(FpV)), kA=hex_tree(kA), kB=hex_tree(kB),
                kC=hex_tree(kC), kD=hex_tree(kD), kE=hex_tree(kE), kF=hex_tree(columns(kF)))


if __name__ == "__main__":
    repo, dest = map(Path, sys.argv[1:])
    dest.mkdir(parents=True, exist_ok=True)
    for name in ("MODP", "MODPw3"):
        (dest / f"{name}.json").write_bytes(json.dumps(convert(repo, name)).encode() + b"\n")
