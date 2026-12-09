#!/usr/bin/env python3
"""Find the Pratt certificate that SafeVote/Profile/Parameters.lean checks.

q = 2^256 - 189 is the order of the group. A Pratt certificate shows that a
number n is prime with a witness a and the prime factors of n - 1: the
(n - 1)-th power of a is one modulo n, and its ((n - 1) / r)-th power is not
one for every prime factor r. Every odd factor needs a line of its own, down
to two. This script factors each n - 1 that comes up and prints the lines of
`qCertificate` as the Lean file holds them: largest prime first, the least
witness, the factors in increasing order with their exponents.

    python3 scripts/pratt-certificate.py

It needs the Python standard library alone and takes a few seconds. Nothing it
prints is trusted. Lean's kernel runs `Pratt.check` on the lines in
Parameters.lean, and `Pratt.check_sound` proves that every number in an
accepted certificate is prime.
"""
import math

Q = 2**256 - 189
BOUND = 1_000_000
WIDTH = 100


def primes_below(limit):
    flags = bytearray([1]) * limit
    flags[0:2] = b"\x00\x00"
    for p in range(2, math.isqrt(limit - 1) + 1):
        if flags[p]:
            flags[p * p :: p] = bytearray(len(range(p * p, limit, p)))
    return [p for p in range(limit) if flags[p]]


SMALL = primes_below(BOUND)


def probably_prime(n):
    """Miller-Rabin with fixed bases. It only decides when to stop splitting."""
    d, s = n - 1, 0
    while d % 2 == 0:
        d //= 2
        s += 1
    for a in SMALL[:30]:
        x = pow(a, d, n)
        if x in (1, n - 1):
            continue
        for _ in range(s - 1):
            x = x * x % n
            if x == n - 1:
                break
        else:
            return False
    return True


def split(n):
    """A proper factor of n by Pollard's p - 1 method.

    It finds a prime factor p of n once every prime power in p - 1 is below
    BOUND. Every composite that comes up for this q has such a factor.
    """
    a = 2
    for i, p in enumerate(SMALL):
        e = p
        while e * p < BOUND:
            e *= p
        a = pow(a, e, n)
        if i % 1000 == 999 or i + 1 == len(SMALL):
            g = math.gcd(a - 1, n)
            if 1 < g < n:
                return g
            if g == n:
                break
    raise SystemExit(f"could not split {n}")


def factorisation(n):
    """The prime factors of n with their exponents, in increasing order."""
    found = {}
    for p in SMALL:
        if p * p > n:
            break
        while n % p == 0:
            found[p] = found.get(p, 0) + 1
            n //= p
    pending = [n] if n > 1 else []
    while pending:
        m = pending.pop()
        if m < BOUND * BOUND or probably_prime(m):
            found[m] = found.get(m, 0) + 1
        else:
            f = split(m)
            pending += [f, m // f]
    return sorted(found.items())


def passes(n, a, factors):
    """Lucas's test for n with witness a, as `Pratt.check` runs it."""
    return pow(a, n - 1, n) == 1 and all(pow(a, (n - 1) // r, n) != 1 for r, _ in factors)


def certificate(n):
    """One line for n and for every odd prime below it that the proof uses."""
    lines, pending = {}, [n]
    while pending:
        n = pending.pop()
        if n == 2 or n in lines:
            continue
        factors = factorisation(n - 1)
        witness = next(a for a in range(2, n) if passes(n, a, factors))
        lines[n] = (witness, factors)
        pending += [r for r, _ in factors]
    return sorted(lines.items(), reverse=True)


def check(lines):
    """What `Pratt.check` checks. Lean's kernel repeats it."""
    primes = {n for n, _ in lines} | {2}
    for n, (witness, factors) in lines:
        assert math.prod(r**k for r, k in factors) == n - 1, n
        assert all(r in primes and r < n for r, _ in factors), n
        assert passes(n, witness, factors), n


def lean(lines):
    """The lines as they stand between the brackets of `qCertificate`."""
    out = []
    for n, (witness, factors) in lines:
        items = [f"({r}, {k})" for r, k in factors]
        head = f"  ⟨{n}, {witness},"
        whole = f"{head} [{', '.join(items)}]⟩,"
        if len(whole) <= WIDTH:
            out.append(whole)
            continue
        out.append(head)
        row = "    ["
        for i, item in enumerate(items):
            piece = item + ("," if i + 1 < len(items) else "]⟩,")
            if len(row) + len(piece) + (0 if row.endswith("[") else 1) > WIDTH:
                out.append(row)
                row = "     " + piece
            else:
                row += ("" if row.endswith("[") else " ") + piece
        out.append(row)
    return "\n".join(out)[:-1]


if __name__ == "__main__":
    found = certificate(Q)
    check(found)
    print(lean(found))
