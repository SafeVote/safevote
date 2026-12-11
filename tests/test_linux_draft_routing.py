"""Regression controls from a cross-linked Linux x86-64 private candidate."""
from pathlib import Path
import runpy
import unittest

driver = runpy.run_path(str(Path(__file__).resolve().parents[1] /
                            "scripts/check-linux-draft-routing.py"))
check = driver["check"]

# GNU objdump 2.47 excerpts, with the new stack-clear sites shown at
# illustrative addresses. Keep both proof commitments and the shared
# Linux sites independent of the checker's route table.
HEADERS = """
  NEEDED               libleanshared.so
  SONAME               libsafevote.so
0000000000000000      DF *UND* 0000000000000000  Base        lean_nat_powmod
00000000003f9de8 R_X86_64_JUMP_SLOT  lean_nat_powmod@Base
"""
TEXT = """
libsafevote.so:     file format elf64-x86-64
Disassembly of section .text:
00000000001fb170 <lp_safevote___private_SafeVote_Format2_ContestProof_0__SafeVote_Format2_ContestProof_liftedDraw___redArg>:
  1fb195: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb1b5: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000001fb210 <lp_safevote___private_SafeVote_Format2_ContestProof_0__SafeVote_Format2_ContestProof_liftedDraw___redArg___boxed>:
  1fb235: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb255: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000001fb2f0 <lp_safevote___private_SafeVote_Format2_ContestProof_0__SafeVote_Format2_ContestProof_liftedDraw>:
  1fb315: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb335: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000001fb390 <lp_safevote___private_SafeVote_Format2_ContestProof_0__SafeVote_Format2_ContestProof_liftedDraw___boxed>:
  1fb3b9: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb3d9: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000001fb740 <lp_safevote_SafeVote_Format2_ContestProof_prove>:
  1fb772: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb792: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000001fb830 <lp_safevote_List_mapTR_loop___at___00__private_SafeVote_Format2_ContestProof_0__SafeVote_Format2_ContestProof_buildPart_spec__0___redArg>:
  1fb915: call   3e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>
  1fb937: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
00000000002c1e80 <lp_safevote___private_SafeVote_Format2_ProofAssembly_0__SafeVote_Format2_ContestProof_encodeBranch>:
  2c1eac: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
  2c1ee2: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>
0000000000342120 <lp_safevote_SafeVote_Profile_power>:
  34212a: jmp    3eb390 <lean_nat_powmod@plt>
0000000000342130 <lp_safevote_SafeVote_Profile_power___boxed>:
  342144: call   3eb390 <lean_nat_powmod@plt>
0000000000342330 <lp_safevote_SafeVote_Profile_member>:
  342368: call   3eb390 <lean_nat_powmod@plt>
0000000000342c80 <lp_safevote_SafeVote_Profile_signatureOK>:
  342e07: call   3eb390 <lean_nat_powmod@plt>
0000000000344540 <lp_safevote_SafeVote_Profile_commitments>:
  34456b: call   3eb390 <lean_nat_powmod@plt>
  34457d: call   3eb390 <lean_nat_powmod@plt>
  344610: call   3eb390 <lean_nat_powmod@plt>
  344622: call   3eb390 <lean_nat_powmod@plt>
0000000000345f40 <lp_safevote_SafeVote_Profile_ratio>:
  34601d: call   3eb390 <lean_nat_powmod@plt>
00000000003468b0 <lp_safevote___private_SafeVote_Profile_Interpolation_0__SafeVote_Profile_Interpolation_gapInverse___redArg>:
  3469d4: call   3eb390 <lean_nat_powmod@plt>
000000000034b240 <lp_safevote_List_all___at___00SafeVote_Profile_Pratt_Line_ok_spec__1>:
  34b323: call   3eb390 <lean_nat_powmod@plt>
000000000034b630 <lp_safevote_SafeVote_Profile_Pratt_Line_ok>:
  34b738: call   3eb390 <lean_nat_powmod@plt>
000000000036ee40 <lp_safevote_SafeVote_Sig_Ed25519_decode>:
  36f241: call   3eb390 <lean_nat_powmod@plt>
00000000003702b0 <_init_lp_safevote_SafeVote_Sig_Ed25519_decode___closed__3>:
  3702db: jmp    3eb390 <lean_nat_powmod@plt>
  370334: jmp    3eb390 <lean_nat_powmod@plt>
00000000003dcd80 <Hacl_Bignum4096_mul>:
00000000003dd340 <Hacl_Bignum4096_mod_exp_consttime>:
  3dd430: call   3df450 <exp_consttime_precomp>
00000000003de620 <Hacl_Bignum4096_mod_precomp>:
00000000003df420 <Hacl_Bignum4096_mod_exp_consttime_precomp>:
  3df43f: call   3df450 <exp_consttime_precomp>
00000000003df450 <exp_consttime_precomp>:
00000000003e48e0 <safevote_power_bytes>:
  3e4963: call   3e4a30 <power_words>
00000000003e4a30 <power_words>:
  3e4a8e: call   3df420 <Hacl_Bignum4096_mod_exp_consttime_precomp>
  3e4a93: call   3e4fe0 <clear_hacl_stack>
00000000003e4cb8 <lp_safevote_SafeVote_Profile_Scalar256_power>:
  3e4cb8: jmp    3e48e0 <safevote_power_bytes>
00000000003e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>:
  3e4dbb: call   3e4a30 <power_words>
  3e4dcf: call   3e4a30 <power_words>
  3e4de2: call   3dcd80 <Hacl_Bignum4096_mul>
  3e4de7: call   3e4fe0 <clear_hacl_stack>
  3e4ec8: call   3de620 <Hacl_Bignum4096_mod_precomp>
  3e4ecd: call   3e4fe0 <clear_hacl_stack>
00000000003e4fe0 <clear_hacl_stack>:
Disassembly of section .plt:
00000000003eb390 <lean_nat_powmod@plt>:
  3eb390: jmp    *0xea52(%rip)        # 3f9de8 <lean_nat_powmod@Base>
"""


class LinuxRoutingTests(unittest.TestCase):
    def test_linked_routes(self):
        check(HEADERS, TEXT)
        self.assertEqual(TEXT.count("<lean_nat_powmod@plt>"), 16)

    def test_private_and_public_transfers(self):
        for old, new in (
            ("1fb195: call   3e4cb8", "1fb195: call   3e4cb9"),
            ("2c1ee2: call   3e4cc0 <lp_safevote_SafeVote_Profile_Scalar256_powerProduct>",
             "2c1ee2: call   3eb390 <lean_nat_powmod@plt>"),
            ("3e4dcf: call   3e4a30 <power_words>", "3e4dcf: call *%rax"),
            ("3e4cb8: jmp    3e48e0 <safevote_power_bytes>", "3e4cb8: ret"),
            ("3df420 <Hacl_Bignum4096_mod_exp_consttime_precomp>", "3df420 <exp_vartime_precomp>"),
            ("34212a: jmp    3eb390 <lean_nat_powmod@plt>", "34212a: ret"),
            ("3e4ec8: call", "3e4ec0: call 34e9f0 <unused_power>\n3e4ec8: call"),
            ("3e4a93: call   3e4fe0 <clear_hacl_stack>", "3e4a93: nop"),
            ("3e4de7: call   3e4fe0 <clear_hacl_stack>", "3e4de7: nop"),
            ("3e4ecd: call   3e4fe0 <clear_hacl_stack>", "3e4ecd: nop"),
            ("3eb390: jmp", "3eb390: call"),
            ("0xea52(%rip)", "0xea62(%rip)"),
            ("elf64-x86-64", "elf64-littleaarch64"),
        ):
            with self.subTest(old=old):
                self.assertIn(old, TEXT)
                with self.assertRaises(ValueError):
                    check(HEADERS, TEXT.replace(old, new, 1))
        extra = "Disassembly of section .text:\n00000000003fe000 <unexpected>:\n3fe000: call 3e4a30 <power_words>"
        with self.assertRaises(ValueError):
            check(HEADERS, TEXT + extra)

    def test_import(self):
        for headers in (HEADERS.replace("libleanshared", "other"), HEADERS.replace("UND", "ABS"),
                        HEADERS.replace("3f9de8", "3f9df0"), HEADERS.replace("JUMP_SLOT", "GLOB_DAT"),
                        HEADERS + "00000000003f9df0 R_X86_64_JUMP_SLOT lean_nat_powmod\n"):
            with self.assertRaises(ValueError):
                check(headers, TEXT)


if __name__ == "__main__":
    unittest.main()
