import SafeVote.Sig

/-! Acceptance of the fixed-width composite envelopes at the public verifier.
    The component checks below are the executable primitive operations. -/
namespace SafeVote.Sig

private def SizedPart (p : Scheme) (k m s : Bytes) : Prop :=
  k.size = p.keySize ∧ s.size = p.signatureSize ∧ p.verify k m s = true

private def Matches (ps : List Scheme) (k m s : Bytes) : Prop :=
  k.size = (ps.map Scheme.keySize).sum ∧ s.size = (ps.map Scheme.signatureSize).sum ∧
    (slices ps k s).all (fun x => x.1.verify x.2.1 m x.2.2) = true

private theorem matches_all (p : Scheme) (ps : List Scheme) (k m s : Bytes) :
    (Scheme.all (p :: ps)).verify k m s = true ↔ Matches (p :: ps) k m s := by
  simp [Matches, Scheme.all, and_assoc]

private theorem splitBytes (a : Bytes) (n : Nat) :
    a = a.extract 0 n ++ a.extract n a.size := by
  simp

private theorem matches_cons (p : Scheme) (ps : List Scheme) (k m s : Bytes) :
    Matches (p :: ps) k m s ↔
      ∃ a b x y : Bytes, k = a ++ b ∧ s = x ++ y ∧ SizedPart p a m x ∧ Matches ps b m y := by
  simp only [Matches, List.map_cons, List.sum_cons, slices_cons, List.all_cons, Bool.and_eq_true,
    SizedPart]
  constructor
  · rintro ⟨hk, hs, head, tail⟩
    refine ⟨_, _, _, _, splitBytes k p.keySize,
      splitBytes s p.signatureSize, ⟨?_, ?_, head⟩, ?_, ?_, tail⟩ <;>
      simp only [ByteArray.size_extract] <;> omega
  · rintro ⟨a,b,x,y,rfl,rfl,⟨ak,xs,head⟩,bk,ys,tail⟩
    rw [ByteArray.extract_append_eq_left ak.symm, ByteArray.extract_append_eq_left xs.symm,
      ByteArray.extract_append_eq_right ak.symm ByteArray.size_append,
      ByteArray.extract_append_eq_right xs.symm ByteArray.size_append]
    exact ⟨by simp [ak,bk], by simp [xs,ys], head, tail⟩

private theorem matches_one (p : Scheme) (k m s : Bytes) :
    Matches [p] k m s ↔ SizedPart p k m s := by
  simp only [Matches, List.map_cons, List.map_nil, List.sum_cons, List.sum_nil, Nat.add_zero,
    slices, List.all_cons, List.all_nil, Bool.and_true, SizedPart]
  constructor <;> rintro ⟨hk,hs,ok⟩ <;> refine ⟨hk,hs,?_⟩
  · simpa [← hk, ← hs] using ok
  · simpa [← hk, ← hs] using ok

/-- The two components sign the RFC 10073 representative. The ML-DSA context
    is the algorithm label and the ECDSA decoder uses the curve's fixed width. -/
theorem verify_composite_iff (alg : Composite.Algorithm) (pk M sig ctx : Bytes) :
    verify (.composite alg) pk M sig ctx = true ↔
      let msg := Composite.Prefix ++ alg.Label.toUTF8 ++ ⟨#[ctx.size.toUInt8]⟩ ++ ctx ++ alg.PH M
      ctx.size ≤ 255 ∧ ∃ mlKey ecKey mlSig ecSig : Bytes,
        pk = mlKey ++ ecKey ∧ sig = mlSig ++ ecSig ∧
        (mlKey.size = MlDsa.publicKeyLength alg.MLDSA ∧ mlSig.size = MlDsa.signatureLength alg.MLDSA ∧
          MlDsa.Verify alg.MLDSA mlKey msg mlSig alg.Label.toUTF8 = true) ∧
        (ecKey.size = alg.Trad.curve.publicKeyLength ∧ ecSig.size = alg.Trad.curve.fixedLength ∧
          Ecdsa.verifyBytes alg.Trad.curve alg.Trad.Hash alg.Trad.curve.decodeFixed ecKey msg ecSig = true) := by
  simp only [verify, Composite.VerifyFixed, Bool.and_eq_true, decide_eq_true_eq, matches_all,
    matches_cons (Composite.mldsa alg), matches_one]
  rfl

/-- The three-part envelope checks the same representative three times. Its
    SLH-DSA component has the separate context selected by the caller. -/
theorem verify_compositeSlhDsa_iff (alg : Composite.Algorithm) (p : SlhDsa.Params)
    (slhCtx pk M sig ctx : Bytes) :
    verify (.compositeSlhDsa alg p slhCtx) pk M sig ctx = true ↔
      let msg := Composite.Prefix ++ alg.Label.toUTF8 ++ ⟨#[ctx.size.toUInt8]⟩ ++ ctx ++ alg.PH M
      ctx.size ≤ 255 ∧ ∃ mlKey ecKey slhKey mlSig ecSig slhSig : Bytes,
        pk = mlKey ++ (ecKey ++ slhKey) ∧ sig = mlSig ++ (ecSig ++ slhSig) ∧
        (mlKey.size = MlDsa.publicKeyLength alg.MLDSA ∧ mlSig.size = MlDsa.signatureLength alg.MLDSA ∧
          MlDsa.Verify alg.MLDSA mlKey msg mlSig alg.Label.toUTF8 = true) ∧
        (ecKey.size = alg.Trad.curve.publicKeyLength ∧ ecSig.size = alg.Trad.curve.fixedLength ∧
          Ecdsa.verifyBytes alg.Trad.curve alg.Trad.Hash alg.Trad.curve.decodeFixed ecKey msg ecSig = true) ∧
        (slhKey.size = SlhDsa.publicKeyLength p ∧ slhSig.size = SlhDsa.signatureLength p ∧
          SlhDsa.slh_verify p msg slhSig slhCtx slhKey = true) := by
  simp only [verify, Composite.VerifyFixed, Bool.and_eq_true, decide_eq_true_eq, matches_all,
    matches_cons (Composite.mldsa alg), matches_cons (Composite.trad alg), matches_one]
  apply and_congr_right
  intro _
  constructor
  · rintro ⟨mk,_,ms,_,keys,sigs,ml,ek,sk,es,ss,rfl,rfl,ec,slh⟩
    exact ⟨mk,ek,sk,ms,es,ss,keys,sigs,ml,ec,slh⟩
  · rintro ⟨mk,ek,sk,ms,es,ss,keys,sigs,ml,ec,slh⟩
    exact ⟨mk,_,ms,_,keys,sigs,ml,ek,sk,es,ss,rfl,rfl,ec,slh⟩

end SafeVote.Sig
