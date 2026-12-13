#!/usr/bin/env python3
"""Print either P-384 Pratt certificate offline: python3 primes.py {field,order}."""
import argparse
from pathlib import Path
from runpy import run_path

FIELD = 2**384 - 2**128 - 2**96 + 2**32 - 1
ORDER = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFC7634D81F4372DDF581A0DB248B0A77AECEC196ACCC52973

# Extra trial divisors for large cofactors in each p-1 factorization tree.
# The six order hints came from FactorDB. Lean checks all factors and witnesses.
CERTIFICATES = {
    "field": (FIELD, [6051631, 105957871, 807145746439, 1357291859799823621,
                      529709925838459440593]),
    "order": (ORDER, [1276987, 8463023, 154950581, 1436833069313,
                      55942463741690639, 1124679999981664229965379347]),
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
