"""Make the vector files of this directory from the published sources.

Usage: python3 -I tests/sig/vectors/convert.py <sources> <out>

<sources> holds one directory for each download, named as SOURCES below names it. Nothing in
it is run: every file is read as data. The output depends on nothing but those files, so a
second run over the same files writes the same bytes and the same manifest.

Each vector file is gzip'ed text with one case on each line:

    <expected> <request> # <where the case comes from>

<request> is a request to the test driver, tests/sig/SigDriver.lean. For a `verify` request
<expected> is `1` where the source says the signature is valid, `0` where it says invalid
and `?` where it says that either verdict conforms. For a `hash` or `monte` request it is
the answer the source gives. Byte strings are hexadecimal and `-` is the empty string.
"""

import base64
import gzip
import hashlib
import json
import re
import sys
import zipfile
from pathlib import Path

ACVP = "https://raw.githubusercontent.com/usnistgov/ACVP-Server/c719d09ba78c58c8a2083f0967c23fafb2e088bc/gen-val/json-files/"
CAVP = "https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Algorithm-Validation-Program/documents/"
EXAMPLES = "https://csrc.nist.gov/CSRC/media/Projects/Cryptographic-Standards-and-Guidelines/documents/examples/"
EXAMPLE_NAMES = [
    "SHA3-224_Msg0", "SHA3-256_Msg0", "SHA3-384_Msg0", "SHA3-512_Msg0",
    "SHA3-224_1600", "SHA3-256_1600", "SHA3-384_1600", "SHA3-512_1600",
    "SHAKE128_Msg0", "SHAKE256_Msg0", "SHAKE128_Msg1600", "SHAKE256_Msg1600",
    "SHA384", "SHA512",
]
WYCHEPROOF_ECDSA = [
    ("ecdsa_secp256r1_sha256_test.json", "ecdsa-der:p256:sha256"),
    ("ecdsa_secp256r1_sha256_p1363_test.json", "ecdsa:p256:sha256"),
    ("ecdsa_secp256r1_sha512_test.json", "ecdsa-der:p256:sha512"),
    ("ecdsa_secp256r1_sha512_p1363_test.json", "ecdsa:p256:sha512"),
    ("ecdsa_secp384r1_sha256_test.json", "ecdsa-der:p384:sha256"),
    ("ecdsa_secp384r1_sha384_test.json", "ecdsa-der:p384:sha384"),
    ("ecdsa_secp384r1_sha384_p1363_test.json", "ecdsa:p384:sha384"),
    ("ecdsa_secp384r1_sha512_test.json", "ecdsa-der:p384:sha512"),
    ("ecdsa_secp384r1_sha512_p1363_test.json", "ecdsa:p384:sha512"),
    ("ecdsa_secp521r1_sha512_test.json", "ecdsa-der:p521:sha512"),
    ("ecdsa_secp521r1_sha512_p1363_test.json", "ecdsa:p521:sha512"),
]
WYCHEPROOF_MLDSA = [
    ("mldsa_44_verify_test.json", "ml-dsa-44"),
    ("mldsa_65_verify_test.json", "ml-dsa-65"),
    ("mldsa_87_verify_test.json", "ml-dsa-87"),
]
RFC10073 = {
    "id-ML-DSA-44": "ml-dsa-44",
    "id-ML-DSA-65": "ml-dsa-65",
    "id-ML-DSA-87": "ml-dsa-87",
    "id-MLDSA44-ECDSA-P256-SHA256": "composite-der:mldsa44-ecdsa-p256-sha256",
    "id-MLDSA65-ECDSA-P256-SHA512": "composite-der:mldsa65-ecdsa-p256-sha512",
    "id-MLDSA65-ECDSA-P384-SHA512": "composite-der:mldsa65-ecdsa-p384-sha512",
    "id-MLDSA87-ECDSA-P384-SHA512": "composite-der:mldsa87-ecdsa-p384-sha512",
    "id-MLDSA87-ECDSA-P521-SHA512": "composite-der:mldsa87-ecdsa-p521-sha512",
}
# ed25519-speccheck states no verdicts: its twelve cases tell verification rules apart. These
# are the verdicts of the rule in SafeVote/Sig/Ed25519.lean, case by case as the README of
# that repository describes them: 0 and 1 have a public key of small order and 2 an R of
# small order; 3 satisfies the equation with points that are not of small order; 4 and 5
# satisfy only the equation multiplied by 8; 6 and 7 have S not below L; 8 and 9 have an R
# that is not the encoding of its point; 10 and 11 have such a public key.
SPECCHECK = [0, 0, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0]

NIST_SOFTWARE = "NIST software notice of the ACVP-Server repository, kept in NOTICE.txt"
US_GOVERNMENT = "Work of the United States Government, not subject to copyright in the United States"
SOURCES = [
    {
        "id": "nist-examples",
        "title": "NIST, Cryptographic Standards and Guidelines, Examples with Intermediate Values",
        "version": "as published on 2026-12-09",
        "license": US_GOVERNMENT,
        "files": [(f"nist-examples/{name}.pdf", f"{EXAMPLES}{name}.pdf") for name in EXAMPLE_NAMES],
        "note": "The text of each document was taken out with PDFKit into nist-examples-text.",
    },
    {
        "id": "cavp",
        "title": "NIST, Cryptographic Algorithm Validation Program, byte-oriented test vectors for SHA-3, SHAKE and SHA-2",
        "version": "CAVS 19.0 of 2016-01-28 (SHA-3, SHAKE), CAVS 11.0 and 11.1 of 2011 (SHA-2)",
        "license": US_GOVERNMENT,
        "files": [
            ("cavp-sha3/sha-3bytetestvectors.zip", f"{CAVP}sha3/sha-3bytetestvectors.zip"),
            ("cavp-shake/shakebytetestvectors.zip", f"{CAVP}sha3/shakebytetestvectors.zip"),
            ("cavp-sha2/shabytetestvectors.zip", f"{CAVP}shs/shabytetestvectors.zip"),
        ],
    },
    {
        "id": "acvp",
        "title": "NIST, ACVP-Server, gen-val/json-files, ML-DSA-sigVer-FIPS204 and SLH-DSA-sigVer-FIPS205",
        "version": "commit c719d09ba78c58c8a2083f0967c23fafb2e088bc (release v1.1.0.44)",
        "license": NIST_SOFTWARE,
        "files": [
            (f"acvp-{short}/{name}.json", f"{ACVP}{long}/{name}.json")
            for short, long in (("mldsa", "ML-DSA-sigVer-FIPS204"), ("slhdsa", "SLH-DSA-sigVer-FIPS205"))
            for name in ("prompt", "expectedResults", "internalProjection")
        ],
    },
    {
        "id": "wycheproof",
        "title": "Project Wycheproof, testvectors_v1",
        "version": "commit c0cfeee0654850a5f407628a00381e6e685227cd of https://github.com/C2SP/wycheproof",
        "license": "Apache License 2.0, kept in LICENSE-Apache-2.0.txt",
        "files": [
            (f"wycheproof/files/{name}", f"testvectors_v1/{name}")
            for name in [name for name, _ in WYCHEPROOF_ECDSA + WYCHEPROOF_MLDSA] + ["ed25519_test.json"]
        ],
    },
    {
        "id": "speccheck",
        "title": "ed25519-speccheck, cases.json",
        "version": "branch main of https://github.com/novifinancial/ed25519-speccheck on 2026-12-09",
        "license": "Apache License 2.0, kept in LICENSE-Apache-2.0.txt",
        "files": [
            ("speccheck/cases.json", "https://raw.githubusercontent.com/novifinancial/ed25519-speccheck/main/cases.json"),
        ],
    },
    {
        "id": "rfc10073",
        "title": "IETF, RFC 10073, Appendix E, Test Vectors",
        "version": "November 2026",
        "license": "Revised BSD License of the IETF Trust for code components, legend kept in NOTICE.txt",
        "files": [("rfc10073/rfc10073.txt", "https://www.rfc-editor.org/rfc/rfc10073.txt")],
    },
]


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def word(digits):
    """A byte string for the driver: lower-case hexadecimal, or `-` when empty."""
    assert len(digits) % 2 == 0 and re.fullmatch(r"[0-9a-fA-F]*", digits), digits[:40]
    return digits.lower() if digits else "-"


def paragraphs(text):
    """The cases of a CAVS response file: its paragraphs of `key = value` lines, each with
    the bracketed settings above it."""
    settings, case, cases = {}, {}, []
    for line in [line.strip() for line in text.splitlines()] + [""]:
        if not line or line.startswith("#") or line.startswith("["):
            if case:
                cases.append({**settings, **case})
                case = {}
            setting = re.fullmatch(r"\[(.+?) = (.+)\]", line)
            if setting:
                settings[setting.group(1)] = setting.group(2)
            continue
        key, value = line.split(" = ")
        case[key] = value
    return cases


def message(case):
    """The message of a CAVS case: `Len` counts bits, and a message of no bits is written 00."""
    bits = int(case["Len"])
    assert bits % 8 == 0 and (bits == 0 or len(case["Msg"]) * 4 == bits), case
    return word(case["Msg"] if bits else "")


def every(cases, step):
    return [case for index, case in enumerate(cases) if index % step == 0]


def cavp(sources):
    """Every short message, every tenth long message and every tenth output length, and the
    Monte Carlo tests of the fixed-length functions."""
    lines = []
    with zipfile.ZipFile(sources / "cavp-sha3/sha-3bytetestvectors.zip") as archive:
        for bits in (224, 256, 384, 512):
            for kind, step in (("ShortMsg", 1), ("LongMsg", 10)):
                member = f"SHA3_{bits}{kind}.rsp"
                for case in every(paragraphs(archive.read(member).decode("ascii")), step):
                    lines.append(f"{word(case['MD'])} hash sha3-{bits} {message(case)} # cavp {member} Len={case['Len']}")
            member = f"SHA3_{bits}Monte.rsp"
            lines.append(monte("sha3", f"sha3-{bits}", member, paragraphs(archive.read(member).decode("ascii"))))
    with zipfile.ZipFile(sources / "cavp-shake/shakebytetestvectors.zip") as archive:
        for bits in (128, 256):
            for kind, step in (("ShortMsg", 1), ("LongMsg", 10)):
                member = f"SHAKE{bits}{kind}.rsp"
                for case in every(paragraphs(archive.read(member).decode("ascii")), step):
                    length = int(case["Outputlen"])
                    assert length % 8 == 0 and len(case["Output"]) * 4 == length
                    lines.append(
                        f"{word(case['Output'])} hash shake{bits} {message(case)} {length // 8} # cavp {member} Len={case['Len']}"
                    )
            member = f"SHAKE{bits}VariableOut.rsp"
            for case in every(paragraphs(archive.read(member).decode("ascii")), 10):
                length = int(case["Outputlen"])
                assert length % 8 == 0 and len(case["Output"]) * 4 == length
                assert len(case["Msg"]) * 4 == int(case["Input Length"])
                lines.append(
                    f"{word(case['Output'])} hash shake{bits} {word(case['Msg'])} {length // 8} # cavp {member} COUNT={case['COUNT']}"
                )
    with zipfile.ZipFile(sources / "cavp-sha2/shabytetestvectors.zip") as archive:
        for bits in (384, 512):
            for kind, step in (("ShortMsg", 1), ("LongMsg", 10)):
                member = f"shabytetestvectors/SHA{bits}{kind}.rsp"
                for case in every(paragraphs(archive.read(member).decode("ascii")), step):
                    lines.append(f"{word(case['MD'])} hash sha{bits} {message(case)} # cavp {member} Len={case['Len']}")
            member = f"shabytetestvectors/SHA{bits}Monte.rsp"
            lines.append(monte("sha2", f"sha{bits}", member, paragraphs(archive.read(member).decode("ascii"))))
    return lines


def monte(family, name, member, cases):
    """A Monte Carlo test: the seed, then the digest at each of its 100 checkpoints."""
    assert list(cases[0]) == ["L", "Seed"] and [int(case["COUNT"]) for case in cases[1:]] == list(range(100))
    digests = ",".join(word(case["MD"]) for case in cases[1:])
    return f"{digests} monte {family} {name} {word(cases[0]['Seed'])} # cavp {member}"


def examples(sources):
    """The digest of each example document: of the empty message and of 200 bytes A3 for
    SHA-3 and SHAKE, of "abc" and of the 112-character message for SHA-384 and SHA-512."""
    lines = []
    for name in EXAMPLE_NAMES:
        pages = (sources / f"nist-examples-text/{name}.txt").read_text(encoding="utf-8").splitlines()
        # Between two pages the text has a marker, a rule and sometimes a page number.
        text = [
            line.strip()
            for line in pages
            if line.strip() and "=== PDF page" not in line and not re.fullmatch(r"-+|\d{1,3}", line.strip())
        ]
        if name.startswith("SHA3-") or name.startswith("SHAKE"):
            start = text.index("Msg as bit string")
            bits = []
            for line in text[start + 1 :]:
                if not re.fullmatch(r"[01]( [01])*", line.strip()):
                    break
                bits += [int(bit) for bit in line.split()]
            assert len(bits) == (0 if name.endswith("Msg0") else 1600), (name, len(bits))
            # FIPS 202, Appendix B.1: the first bit of a byte is its least significant bit.
            octets = bytes(sum(bit << k for k, bit in enumerate(bits[i : i + 8])) for i in range(0, len(bits), 8))
            marker = "Hash val is" if name.startswith("SHA3-") else "Output val is"
            start = len(text) - 1 - text[::-1].index(marker)
            digits = ""
            for line in text[start + 1 :]:
                if not re.fullmatch(r"[0-9A-F]{2}( [0-9A-F]{2})*", line.strip()):
                    break
                digits += line.replace(" ", "").strip()
            function = name.split("_")[0].lower()
            if name.startswith("SHAKE"):
                lines.append(f"{word(digits)} hash {function} {word(octets.hex())} {len(digits) // 2} # nist-examples {name}.pdf")
            else:
                assert len(digits) == int(function[5:]) // 4
                lines.append(f"{word(digits)} hash {function} {word(octets.hex())} # nist-examples {name}.pdf")
        else:
            joined = "\n".join(text) + "\n"
            messages = re.findall(r'Input Message:\s*"([^"]*)"', joined)
            digests = re.findall(r"Message Digest is\n((?:[0-9A-F]{8}(?: [0-9A-F]{8})*\n)+)", joined)
            assert len(messages) == 2 and len(digests) == 2, name
            for text_message, digest in zip(messages, digests):
                octets = text_message.replace("\n", "").encode("ascii")
                digits = re.sub(r"\s", "", digest)
                assert len(digits) == int(name[3:]) // 4
                lines.append(f"{word(digits)} hash {name.lower()} {word(octets.hex())} # nist-examples {name}.pdf")
    return lines


def acvp(sources, directory, sets):
    """The groups that test pure verification with a context (`external`, `pure`) and those
    that test the internal function on a ready message (`internal` without an external μ).
    The prehash groups and the external-μ groups are not what this library implements."""
    prompt = json.loads((sources / directory / "prompt.json").read_text(encoding="utf-8"))
    expected = json.loads((sources / directory / "expectedResults.json").read_text(encoding="utf-8"))
    internal = json.loads((sources / directory / "internalProjection.json").read_text(encoding="utf-8"))
    passed = {
        (group["tgId"], test["tcId"]): test["testPassed"] for group in expected["testGroups"] for test in group["tests"]
    }
    reason = {
        (group["tgId"], test["tcId"]): test["reason"] for group in internal["testGroups"] for test in group["tests"]
    }
    lines = []
    for group in prompt["testGroups"]:
        name = sets.get(group["parameterSet"])
        if name is None:
            continue
        if group["signatureInterface"] == "external" and group["preHash"] == "pure":
            kind = name
        elif group["signatureInterface"] == "internal" and not group.get("externalMu", False):
            kind = f"internal:{name}"
        else:
            continue
        for test in group["tests"]:
            key = (group["tgId"], test["tcId"])
            fields = [test["pk"], test["message"], test["signature"]]
            if kind == name:
                fields.append(test["context"])
            verdict = "1" if passed[key] else "0"
            lines.append(
                f"{verdict} verify {kind} {' '.join(word(field) for field in fields)}"
                f" # acvp {prompt['algorithm']} {prompt['mode']} tgId={key[0]} tcId={key[1]}: {reason[key]}"
            )
    return lines


def wycheproof(sources, name, kind, key, context):
    """A Wycheproof file. `key` reads the public key of a group, and `context` says whether
    the driver's request takes the context of a test."""
    data = json.loads((sources / "wycheproof/files" / name).read_text(encoding="utf-8"))
    lines = []
    for group in data["testGroups"]:
        for test in group["tests"]:
            verdict = {"valid": "1", "invalid": "0", "acceptable": "?"}[test["result"]]
            fields = [key(group), test["msg"], test["sig"], test.get("ctx", "") if context else ""]
            assert context or "ctx" not in test
            lines.append(
                f"{verdict} verify {kind} {' '.join(word(field) for field in fields)}"
                f" # wycheproof {name} tcId={test['tcId']} {','.join(test['flags'])}: {test['comment']}"
            )
    assert len(lines) == data["numberOfTests"]
    return lines


def speccheck(sources):
    cases = json.loads((sources / "speccheck/cases.json").read_text(encoding="utf-8"))
    assert len(cases) == len(SPECCHECK)
    return [
        f"{verdict} verify ed25519 {word(case['pub_key'])} {word(case['message'])} {word(case['signature'])} -"
        f" # speccheck cases.json case {index}"
        for index, (case, verdict) in enumerate(zip(cases, SPECCHECK))
    ]


def rfc10073(sources):
    """Appendix E: for each algorithm of this library, the signature over the message with
    the empty context and the one with the context of the appendix. All are valid."""
    text = (sources / "rfc10073/rfc10073.txt").read_text(encoding="utf-8").splitlines()
    start = text.index("Appendix E.  Test Vectors")
    first = next(i for i in range(start, len(text)) if text[i] == "   {")
    last = text.index("Acknowledgements")
    data = json.loads("".join(line.strip() for line in text[first:last]))
    lines = []
    seen = set()
    for test in data["tests"]:
        kind = RFC10073.get(test["tcId"])
        if kind is None:
            continue
        seen.add(test["tcId"])
        for field, context in (("s", ""), ("sWithContext", data["ctx"])):
            values = [test["pk"], data["m"], test[field], context]
            lines.append(
                f"1 verify {kind} {' '.join(word(base64.b64decode(value, validate=True).hex()) for value in values)}"
                f" # rfc10073 Appendix E {test['tcId']} {field}"
            )
    assert seen == set(RFC10073)
    return lines


def main():
    sources, out = Path(sys.argv[1]), Path(sys.argv[2])
    files = {
        "hash.txt.gz": (["nist-examples", "cavp"], examples(sources) + cavp(sources)),
        "mldsa-acvp.txt.gz": (
            ["acvp"],
            acvp(sources, "acvp-mldsa", {"ML-DSA-44": "ml-dsa-44", "ML-DSA-65": "ml-dsa-65", "ML-DSA-87": "ml-dsa-87"}),
        ),
        "mldsa-wycheproof.txt.gz": (
            ["wycheproof"],
            [
                line
                for name, kind in WYCHEPROOF_MLDSA
                for line in wycheproof(sources, name, kind, lambda group: group["publicKey"], True)
            ],
        ),
        "slhdsa-acvp.txt.gz": (
            ["acvp"],
            acvp(
                sources,
                "acvp-slhdsa",
                {f"SLH-DSA-SHA2-{bits}s": f"slh-dsa-sha2-{bits}s" for bits in (128, 192, 256)},
            ),
        ),
        "ecdsa-wycheproof.txt.gz": (
            ["wycheproof"],
            [
                line
                for name, kind in WYCHEPROOF_ECDSA
                for line in wycheproof(sources, name, kind, lambda group: group["publicKey"]["uncompressed"], False)
            ],
        ),
        "ed25519.txt.gz": (
            ["wycheproof", "speccheck"],
            wycheproof(sources, "ed25519_test.json", "ed25519", lambda group: group["publicKey"]["pk"], False)
            + speccheck(sources),
        ),
        "composite-rfc10073.txt.gz": (["rfc10073"], rfc10073(sources)),
    }
    manifest = {
        "about": "Published test vectors for tests/test_sig.ts, made by convert.py from the sources below.",
        "sources": [
            {
                **{key: value for key, value in source.items() if key != "files"},
                "files": [
                    {"path": path, "from": url, "sha256": sha256((sources / path).read_bytes())}
                    for path, url in source["files"]
                ],
            }
            for source in SOURCES
        ],
        "vectors": [],
    }
    for name, (origins, lines) in files.items():
        assert all(" # " in line and "\n" not in line for line in lines)
        text = ("\n".join(lines) + "\n").encode("utf-8")
        with open(out / name, "wb") as handle:
            with gzip.GzipFile(filename="", mode="wb", fileobj=handle, compresslevel=9, mtime=0) as packed:
                packed.write(text)
        counts = {mark: sum(1 for line in lines if line.split(" ", 2)[1] == "verify" and line[0] == mark) for mark in "10?"}
        manifest["vectors"].append(
            {
                "file": name,
                "sources": origins,
                "sha256": sha256(text),
                "cases": len(lines),
                "valid": counts["1"],
                "invalid": counts["0"],
                "either": counts["?"],
            }
        )
    (out / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")
    for entry in manifest["vectors"]:
        print(entry["file"], entry["cases"], "cases", (out / entry["file"]).stat().st_size, "bytes")


main()
