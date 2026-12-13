import CurveProof
import Lean.Util.CollectAxioms

/-! Pin the suite laws and named signature decisions. Collect every
    axiom transitively used by the proof, including imported lemmas. -/

example : SafeVote.Profile.P384.suite.Laws := CurveProof.P384.laws

open SafeVote.Sig.Ecdsa.Named (Encoding Verdict)

example (form : Encoding) (key message sig ctx : ByteArray) :
    Verdict (SafeVote.Sig.verify (form.dispatch SafeVote.Sig.Ecdsa.P256_SHA256) key message sig ctx)
      (CurveProof.Accepts CurveProof.d256 form 32 32 (SafeVote.Sig.Sha256Spec.digest message) key sig ctx) :=
  CurveProof.p256_sha256 form key message sig ctx

example (form : Encoding) (key message sig ctx : ByteArray) :
    Verdict (SafeVote.Sig.verify (form.dispatch SafeVote.Sig.Ecdsa.P384_SHA384) key message sig ctx)
      (CurveProof.Accepts CurveProof.d384 form 48 48 (SafeVote.Sig.Sha512Spec.digest384 message) key sig ctx) :=
  CurveProof.p384_sha384 form key message sig ctx

example (form : Encoding) (key message sig ctx : ByteArray) :
    Verdict (SafeVote.Sig.verify (form.dispatch SafeVote.Sig.Ecdsa.P521_SHA512) key message sig ctx)
      (CurveProof.Accepts CurveProof.d521 form 66 66 (SafeVote.Sig.Sha512Spec.digest512 message) key sig ctx) :=
  CurveProof.p521_sha512 form key message sig ctx

example (form : Encoding) (i : SafeVote.Sig.Representative.Instance) (key message sig ctx : ByteArray) :
    Verdict (SafeVote.Sig.verify (SafeVote.Sig.CompositeVerdict.dispatch form i.algorithm)
      key message sig ctx) (CurveProof.Composite.Conditions form i key message sig ctx) :=
  CurveProof.Composite.verdict form i key message sig ctx

example (key message sig : ByteArray) :
    Verdict (SafeVote.Format2.ElectionLock.signatureOK key message sig)
      (CurveProof.Composite.LockAccepted key message sig) :=
  CurveProof.Composite.lock_verdict key message sig

example : addOrderOf CurveProof.Ed.base = SafeVote.Sig.Ed25519.L :=
  CurveProof.Ed.base_order

example (key message sig ctx : ByteArray) :
    Verdict (SafeVote.Sig.verify .ed25519 key message sig ctx)
      (CurveProof.Ed.Accepts key message sig ctx) :=
  CurveProof.Ed.verdict key message sig ctx

open Lean in
run_cmd do
  let allowed := [``propext, ``Classical.choice, ``Quot.sound]
  for root in [``CurveProof.P384.laws, ``CurveProof.P384.equiv,
      ``CurveProof.Ed.base_order, ``CurveProof.Ed.verdict,
      ``CurveProof.p256_sha256, ``CurveProof.p384_sha384, ``CurveProof.p521_sha512,
      ``CurveProof.Composite.verdict, ``CurveProof.Composite.lock_verdict] do
    let used ← collectAxioms root
    let extra := used.filter (!allowed.contains ·)
    unless extra.isEmpty do
      throwError "{root} depends on unapproved axioms {extra}"
    logInfo m!"{root} uses {used}"
