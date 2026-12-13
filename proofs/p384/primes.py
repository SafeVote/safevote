#!/usr/bin/env python3
"""Print an offline elliptic-curve Pratt certificate. 'field' and 'order' select P-384."""
import argparse
from pathlib import Path
from runpy import run_path

P384_FIELD = 2**384 - 2**128 - 2**96 + 2**32 - 1
P384_ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF581A0DB248B0A77AECEC196ACCC52973
P521_ORDER = 2**521 - 0x5AE79787C40D069948033FEB708F65A2FC44A36477663B851449048E16EC79BF7

# Extra trial divisors for large cofactors in each p-1 factorization tree.
# P-384 order hints came from FactorDB. The P-521 order hints appear in
# HOL Light's EC/nistp521.ml (PRIME_N521). Lean checks all factors and witnesses.
CERTIFICATES = {
    "ed25519-field": (2**255 - 19, [1923133, 72106336199, 31757755568855353]),
    "ed25519-order": (2**252 + 27742317777372353535851937790883648493,
                      [58964693, 213441916511, 198211423230930754013084525763697]),
    "p256-field": (2**256 - 2**224 + 2**192 + 2**96 - 1,
                   [6700417, 34282281433, 11290956913871]),
    "p256-order": (0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551,
                   [187019741, 622491383, 1002328039319]),
    "field": (P384_FIELD, [6051631, 105957871, 807145746439, 1357291859799823621,
                      529709925838459440593]),
    "order": (P384_ORDER, [1276987, 8463023, 154950581, 1436833069313,
                      55942463741690639, 1124679999981664229965379347]),
    "p521-order": (P521_ORDER, [10577321, 1458105463, 101785224689, 43800962361397,
                                 1647781915921980690468599, 144471089338257942164514676806340723]),
}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("certificate", choices=CERTIFICATES)
    modulus, divisors = CERTIFICATES[parser.parse_args().certificate]
    script = Path(__file__).resolve().parents[2] / "scripts" / "pratt-certificate.py"
    pratt = run_path(str(script))
    pratt["SMALL"].extend(divisors)
    lines = pratt["certificate"](modulus)
    pratt["check"](lines)
    print(pratt["lean"](lines))


if __name__ == "__main__":
    main()
