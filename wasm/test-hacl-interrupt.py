"""Insert named observation points into disposable copies of two pinned HACL* sources."""

import hashlib


def instrument(original, dest, digest, sites):
    source = original.read_bytes()
    if hashlib.sha256(source).hexdigest() != digest:
        raise ValueError(f"Unreviewed HACL* probe input: {original.name}")
    text = source.decode("utf-8")
    for snippet, after, hook in sites:
        start = f"/* SNIPPET_START: {snippet} */"
        stop = f"/* SNIPPET_END: {snippet} */"
        if text.count(start) != 1 or text.count(stop) != 1:
            raise ValueError(f"Expected a unique pinned {snippet} body")
        before, _, rest = text.partition(start)
        body, _, tail = rest.partition(stop)
        if body.count(after) != 1:
            raise ValueError(f"Expected a unique interruption point in {snippet}")
        text = before + start + body.replace(after, after + "\n" + hook) + stop + tail
    dest.write_text("extern void safevote_probe_interrupt(unsigned site);\n" + text, encoding="utf-8")
    return dest


def sources(work, portable):
    # Each condition uses a public loop counter or operand width. All observation
    # points follow a real arithmetic write and precede more work in that kernel.
    fixed = "Hacl_Bignum4096_32.c"
    core = "Hacl_Bignum.c"
    return (
        instrument(portable / fixed, work / fixed,
                   "832d9c9b06733be7a4bbf491544ecfb8e86aebfc414d26aceadff6b2f5a05cdc", [
            ("exp_consttime_precomp", "    amont_mul(ctx_n, mu, resM, tmp0, resM);",
             "    if (i0 == 0U) safevote_probe_interrupt(1U);"),
            ("areduction", "    c0 = Lib_IntTypes_Intrinsics_add_carry_u32(c0, c10, res_j, resb);",
             "    if (i0 == 0U) safevote_probe_interrupt(3U);"),
        ]),
        instrument(portable / core, work / core,
                   "ae95ad0fad5d5ffa002a1778a95cdae8ceb7b44d6d6502fd8c2405344a7a8e68", [
            ("Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint32",
             "  Hacl_Bignum_Karatsuba_bn_karatsuba_mul_uint32(len2, t0, t1, tmp1, t23);",
             "  if (aLen == 128U) safevote_probe_interrupt(2U);"),
        ]),
    )
