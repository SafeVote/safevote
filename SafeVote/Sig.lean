import SafeVote.Sig.Keccak
import SafeVote.Sig.Sha512

/-!
# Hash functions for signature verification

SHA-3 and SHAKE (FIPS 202) and SHA-384 and SHA-512 (FIPS 180-4), which the signature
verifiers of this directory need and the vendored SHA-256 library does not have. They are
tested code, not theorems.
-/
