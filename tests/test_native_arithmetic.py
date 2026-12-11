"""Native arithmetic evidence from GNU objdump and Apple llvm-objdump excerpts."""

from pathlib import Path
import runpy
import unittest


CHECK = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/check-native-arithmetic.py"))
trace = CHECK["trace"]
MAC = ("Darwin", "arm64")
LINUX = ("Linux", "x86_64")

# Only the instructions needed to identify the entries and calls are shown.
APPLE = """
safevote:  file format mach-o arm64

Disassembly of section __TEXT,__text:

00000001041cf854 <__ZNK4lean3mpz4powmERKS0_S2_>:
1041cf854:     stp x22, x21, [sp, #-0x30]!
1041cf878:     bl  0x1042abef0 <___gmpz_init>
1041cf88c:     bl  0x1042b033c <___gmpz_powm>
00000001041d50b8 <_lean_nat_powmod>:
1041d50b8:     sub sp, sp, #0x60
1041d50d0:     b.hi 0x1041d50e8 <_lean_nat_powmod+0x30>
1041d5160:     bl  0x1041cf854 <__ZNK4lean3mpz4powmERKS0_S2_>
00000001042b033c <___gmpz_powm>:
1042b033c:     stp x28, x27, [sp, #-0x60]!
"""
GNU = """
safevote:     file format elf64-x86-64

Disassembly of section .text:

0000000000401000 <lean_nat_powmod>:
  401000:  push    %rbp
  401037:  call    402000 <_ZNK4lean3mpz4powmERKS0_S2_>
0000000000402000 <_ZNK4lean3mpz4powmERKS0_S2_>:
  402000:  endbr64
  402048:  callq   403000 <__gmpz_powm>
0000000000403000 <__gmpz_powm>:
  403000:  push    %r15
"""
DIRECT = GNU.split("  401037:")[0] + "  401037:  addr32 call 403000 <__gmpz_powm@plt>\n"


# Both the portable and the native branches survive in the selector.
APPLE_MEMBER = APPLE + """
0000000100052434 <_lp_safevote_SafeVote_Profile_PublicProof_selectedMember>:
100052434:     adrp x8, 0x1047ae000
100052454:     b    0x100052340 <_lp_safevote_SafeVote_Profile_PublicProof_chainMember>
100052498:     b    0x10000c38c <_lp_safevote_SafeVote_Profile_member>
000000010000c38c <_lp_safevote_SafeVote_Profile_member>:
10000c38c:     stp x20, x19, [sp, #-0x20]!
10000c3c8:     bl   0x1041d50b8 <_lean_nat_powmod>
"""
GNU_MEMBER = GNU + """
0000000000404000 <lp_safevote_SafeVote_Profile_PublicProof_selectedMember>:
  404000:  jmp    405000 <lp_safevote_SafeVote_Profile_member>
0000000000405000 <lp_safevote_SafeVote_Profile_member>:
  405000:  call   401000 <lean_nat_powmod>
"""


# The platform selector keeps other arms. Only the direct call to product
# is the expected native arm. Both commitments use that same selector.
GNU_CHALLENGE = """
0000000000d3e270 <lp_safevote_SafeVote_Format2_SumShares_Scope_challenge>:
  d3e270: push %rbp
  d3e329: call c53730 <lp_safevote_SafeVote_Profile_PublicProof_commitments>
0000000000c53730 <lp_safevote_SafeVote_Profile_PublicProof_commitments>:
  c53730: push %r15
  c53748: call c53580 <lp_safevote_SafeVote_Profile_PublicProof_selected>
  c5377d: call c53580 <lp_safevote_SafeVote_Profile_PublicProof_selected>
0000000000c53580 <lp_safevote_SafeVote_Profile_PublicProof_selected>:
  c53580: push %r15
  c535a0: jmp c53250 <lp_safevote_SafeVote_Profile_PublicProof_joint>
  c53602: call c53330 <lp_safevote_SafeVote_Profile_PublicProof_publicProduct>
  c5364e: call c532a0 <lp_safevote_SafeVote_Profile_PublicProof_product>
0000000000c532a0 <lp_safevote_SafeVote_Profile_PublicProof_product>:
  c532a0: push %r15
  c532b0: call c0aae0 <lp_safevote_SafeVote_Profile_power>
  c532be: call c0aae0 <lp_safevote_SafeVote_Profile_power>
0000000000c0aae0 <lp_safevote_SafeVote_Profile_power>:
  c0aae0: mov 0x451b3a1(%rip),%rdx
  c0aae7: jmp 401000 <lean_nat_powmod>
"""
APPLE_CHALLENGE = """
000000010013f920 <_lp_safevote_SafeVote_Format2_SumShares_Scope_challenge>:
10013f920: stp x28, x27, [sp, #-0x60]!
10013f9ec: bl 0x100052538 <_lp_safevote_SafeVote_Profile_PublicProof_commitments>
0000000100052538 <_lp_safevote_SafeVote_Profile_PublicProof_commitments>:
100052538: stp x24, x23, [sp, #-0x40]!
100052560: bl 0x1000522fc <_lp_safevote_SafeVote_Profile_PublicProof_selected>
100052594: bl 0x1000522fc <_lp_safevote_SafeVote_Profile_PublicProof_selected>
00000001000522fc <_lp_safevote_SafeVote_Profile_PublicProof_selected>:
1000522fc: stp x22, x21, [sp, #-0x30]!
100052414: bl 0x100051fa4 <_lp_safevote_SafeVote_Profile_PublicProof_product>
0000000100051fa4 <_lp_safevote_SafeVote_Profile_PublicProof_product>:
100051fa4: stp x22, x21, [sp, #-0x30]!
100051fbc: bl 0x10000c2c0 <_lp_safevote_SafeVote_Profile_power>
100051fcc: bl 0x10000c2c0 <_lp_safevote_SafeVote_Profile_power>
000000010000c2c0 <_lp_safevote_SafeVote_Profile_power>:
10000c2c0: adrp x8, 0x10486a000
10000c2c8: b 0x1041d50b8 <_lean_nat_powmod>
"""


class NativeArithmeticTests(unittest.TestCase):
    def test_both_public_commitments(self):
        for host, text in ((MAC, APPLE + APPLE_CHALLENGE), (LINUX, GNU + GNU_CHALLENGE)):
            result = trace(host, lambda _: text, public_commitments=True)
            self.assertTrue(result.startswith("SumShares.Scope.challenge call at "))
            for operation in ("PublicProof.commitments", "PublicProof.product"):
                self.assertRegex(result, operation + r" call at 0x[0-9a-f]+, 0x[0-9a-f]+ -> ")
            self.assertTrue(result.endswith(trace(host, lambda _: text)))

    def test_incomplete_guardian_routes(self):
        for bad in (
            GNU_MEMBER,
            DIRECT + GNU_CHALLENGE,  # The server CLI needs an in-image provider.
            GNU + GNU_CHALLENGE.replace("c53730 <", "c53731 <", 1),
            GNU + GNU_CHALLENGE.replace("c53748: call", "c53748: lea"),
            GNU + GNU_CHALLENGE.replace("c5377d:", "c53748:"),
            GNU + GNU_CHALLENGE.replace("c5377d:", "c53775: call c53580 "
                                        "<lp_safevote_SafeVote_Profile_PublicProof_selected>\n  c5377d:"),
            GNU + GNU_CHALLENGE.replace("c53580 <", "c53581 <", 1),
            GNU + GNU_CHALLENGE.replace("c5364e: call", "c5364e: je"),
            GNU + GNU_CHALLENGE.replace("c532b0: call", "c532b0: jmp"),
            GNU + GNU_CHALLENGE.replace("c532be: call c0aae0", "c532be: call c0aaf0"),
            GNU + GNU_CHALLENGE.replace("c0aae7: jmp 401000", "c0aae7: jmp 401001"),
            GNU + GNU_CHALLENGE.replace("c0aae7: jmp", "c0aae7: call *"),
        ):
            with self.subTest(disassembly=bad), self.assertRaises(ValueError):
                trace(LINUX, lambda _: bad, public_commitments=True)

    def test_public_membership_path(self):
        for host, text in ((MAC, APPLE_MEMBER), (LINUX, GNU_MEMBER)):
            result = trace(host, lambda _: text, public_member=True)
            self.assertTrue(result.startswith("PublicProof.selectedMember transfer at "))
            self.assertIn(" -> Profile.member call at ", result)
            self.assertTrue(result.endswith(trace(host, lambda _: text)))

    def test_runtime_alone_or_wrong_caller_is_insufficient(self):
        for bad in (
            GNU,
            GNU_MEMBER.replace("jmp    ", "je     "),
            GNU_MEMBER.replace("jmp    ", "b      "),
            GNU_MEMBER.replace("405000 <", "405010 <", 1),
            GNU_MEMBER.replace("call   401000", "call   401010"),
            GNU_MEMBER.replace("call   401000", "jmp    401000"),
            GNU_MEMBER.replace("405000 <lp", "405000 <other_lp", 1),
            GNU_MEMBER.replace("  405000:", "  405000:  nop\n405004 <other>:\n  405004:"),
        ):
            with self.subTest(disassembly=bad), self.assertRaises(ValueError):
                trace(LINUX, lambda _: bad, public_member=True)

    def test_mac_image(self):
        self.assertEqual(trace(MAC, lambda _: APPLE),
                         "lean_nat_powmod call at 0x1041d5160 -> lean::mpz::powm call at "
                         "0x1041cf88c -> __gmpz_powm at 0x1042b033c (defined in image)")

    def test_static_gmp(self):
        evidence = trace(LINUX, lambda _: GNU)
        self.assertIn("lean::mpz::powm call at 0x402048", evidence)
        self.assertIn("__gmpz_powm at 0x403000 (defined in image)", evidence)

    def test_import_and_direct_call(self):
        # A compiler may emit the call directly in Lean's runtime function.
        evidence = trace(LINUX, lambda _: DIRECT)
        self.assertNotIn("lean::mpz::powm", evidence)
        self.assertIn("__gmpz_powm@plt at 0x403000 (import, provider unchecked)", evidence)
        wrapped = GNU.split("0000000000403000")[0].replace("__gmpz_powm>", "__gmpz_powm@plt>")
        self.assertIn("import, provider unchecked", trace(LINUX, lambda _: wrapped))
        direct = GNU.replace("402000 <_ZNK4lean3mpz4powmERKS0_S2_>", "403000 <__gmpz_powm>", 1)
        self.assertNotIn("lean::mpz::powm", trace(LINUX, lambda _: direct))

    def test_symbols_and_unrelated_mentions_are_insufficient(self):
        for bad in (
            GNU.replace("call    ", "lea     "),
            GNU.replace("callq", "nop"),
            GNU.replace("callq", "bl"),
            GNU.replace("  402048:", "0000000000402040 <other>:\n  402048:"),
            GNU.replace("  402048:", "Disassembly of section .other:\n  402048:"),
            GNU.replace("403000 <", "403010 <", 1),
            GNU.replace("402000 <", "402010 <", 1),
            GNU.replace("403000 <__gmpz_powm>", "403000 <__gmpz_powm+0x10>", 1),
            GNU.replace("  403000:  push    %r15", ""),
            GNU.split("0000000000403000")[0],
            GNU.replace("<lean_nat_powmod>", "<lean_nat_powmod@plt>"),
            DIRECT.replace("call 403000", "call *0x403000(%rip) #"),
            DIRECT.replace("__gmpz_powm@plt", "__gmpz_powm_sec@plt"),
            DIRECT + "  401050:  call 405000 <__gmpz_powm_sec>\n",
            DIRECT + "  401050:  call 405000 <__gmpz_powm@plt>\n",
            DIRECT + "0000000000402010 <lean_nat_powmod>:\n",
            APPLE,
            "",
        ):
            with self.subTest(disassembly=bad), self.assertRaises(ValueError):
                trace(LINUX, lambda _: bad)

    def test_unsupported_host_stops_before_tool_use(self):
        with self.assertRaisesRegex(ValueError, "unsupported target"):
            trace(("Linux", "aarch64"), self.fail)


if __name__ == "__main__":
    unittest.main()
