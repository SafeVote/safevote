import SafeVote.Sig.MlBallLoop
import SafeVote.Sig.MlBytes
import SafeVote.Sig.MlShake

/-! FIPS 204 Algorithm 29 with the Appendix C limit of 121 retries.
The first eight SHAKE256 bytes supply the signs. Every subsequent choice
uses the first byte at most i among the next 122 bytes, or fails. -/
namespace SafeVote.Sig.MlSpec
open KeccakSpec

def indexByte (M : ByteArray) (n : Nat) :=
  (streamByte (absorb 136 M) 136 n).toNat

def firstIndex (M : ByteArray) (i n len : Nat) : Option Nat :=
  (List.range' n len).find? fun j => indexByte M j ≤ i

private theorem first_succ (M : ByteArray) (i n len : Nat) :
    firstIndex M i n (len+1) = (firstIndex M i n len).or
      (if indexByte M (n+len) ≤ i then some (n+len) else none) := by
  simp [firstIndex, List.range'_concat, List.find?_append]

private abbrev AtByte (M : ByteArray) := Cursor (absorb 136 M) 136

private theorem one_byte {M : ByteArray} {n : Nat} {s : Keccak.Sponge} (h : AtByte M n s) :
    (s.squeeze 1).1[0]!.toNat = indexByte M n ∧ AtByte M (n+1) (s.squeeze 1).2 := by
  obtain ⟨bytes, cursor⟩ := squeeze_view (by decide) (by decide) h 1
  refine ⟨?_, cursor⟩
  rw [bytes]
  simp [output, show List.range 1 = [0] by decide, List.toByteArray, indexByte]
  rfl

private def Follows (M : ByteArray) (i n len : Nat) (a : Nat × Keccak.Sponge) : Prop :=
  match firstIndex M i n len with
  | none => i < a.1 ∧ AtByte M (n+len) a.2
  | some k => a.1 = indexByte M k ∧ a.1 ≤ i ∧ AtByte M (k+1) a.2

private def readOne (s : Keccak.Sponge) : BallDraw :=
  ((s.squeeze 1).2, (s.squeeze 1).1[0]!.toNat)

private def tryAgain (i : Nat) (a : BallDraw) (_ : Nat) : BallDraw :=
  if a.swap.1 > i then readOne a.1 else a

private theorem read_ok {M : ByteArray} {i n len : Nat} {s : Keccak.Sponge}
    (h : AtByte M (n+len) s) (miss : firstIndex M i n len = none) :
    Follows M i n (len+1) (readOne s).swap := by
  obtain ⟨b, t⟩ := one_byte h
  unfold Follows
  rw [first_succ, miss]
  by_cases good : indexByte M (n+len) ≤ i
  · rw [ite_eq_left good]
    exact ⟨b, by change (s.squeeze 1).1[0]!.toNat ≤ i; omega, t⟩
  · rw [ite_eq_right good]
    exact ⟨by change i < (s.squeeze 1).1[0]!.toNat; omega, t⟩

private theorem candidate_follows (M : ByteArray) (i n : Nat) (s : Keccak.Sponge)
    (h : AtByte M n s) (fuel : Nat) :
    Follows M i n (fuel+1) ((List.range fuel).foldl (tryAgain i) (readOne s)).swap := by
  induction fuel with
  | zero => exact read_ok h rfl
  | succ fuel ih =>
    rw [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    unfold Follows at ih
    cases e : firstIndex M i n (fuel+1) with
    | none =>
      rw [e] at ih
      rw [tryAgain, ite_eq_left ih.1]
      exact read_ok ih.2 e
    | some k =>
      rw [e] at ih
      unfold Follows
      rw [first_succ, e, tryAgain, ite_eq_right (Nat.not_lt.mpr ih.2.1)]
      exact ih

theorem candidate_spec (M : ByteArray) (i n : Nat) (s : Keccak.Sponge)
    (h : Cursor (absorb 136 M) 136 n s) :
    match firstIndex M i n 122 with
    | none => i < (candidate i s).1 ∧ Cursor (absorb 136 M) 136 (n+122) (candidate i s).2
    | some k => (candidate i s).1 = indexByte M k ∧ (candidate i s).1 ≤ i ∧
        Cursor (absorb 136 M) 136 (k+1) (candidate i s).2 := by
  rw [candidate_eq]
  exact candidate_follows M i n s h 121

private def select (M : ByteArray) (p : MlDsa.Params) (signs : Array Nat)
    (a : Option (MlDsa.IntPoly × Nat)) (i : Nat) : Option (MlDsa.IntPoly × Nat) := do
  let (c, n) ← a
  let k ← firstIndex M i n 122
  let j := indexByte M k
  let sign : Int := if signs[i + p.τ - 256]! = 1 then -1 else 1
  return ((c.set! i c[j]!).set! j sign, k+1)

private abbrev positions (p : MlDsa.Params) :=
  List.range' (256 - p.τ) (256 - (256 - p.τ))

def ball (p : MlDsa.Params) (M : ByteArray) : Option MlDsa.IntPoly :=
  let signs := bits (output (absorb 136 M) 136 0 8)
  ((positions p).foldl (select M p signs) (some (Array.replicate 256 0, 8))).map Prod.fst

private theorem ball_fold (M : ByteArray) (p : MlDsa.Params) (signs : Array Nat)
    (xs : List Nat) (c : MlDsa.IntPoly) (s : Keccak.Sponge) (n : Nat) (h : AtByte M n s) :
    (xs.foldl (ballStep p signs) (some (c, s))).map Prod.fst =
      (xs.foldl (select M p signs) (some (c, n))).map Prod.fst := by
  induction xs generalizing c s n with
  | nil => rfl
  | cons i xs ih =>
    have ok := candidate_spec M i n s h
    rw [List.foldl_cons, List.foldl_cons]
    cases e : firstIndex M i n 122 with
    | none =>
      rw [e] at ok
      have failed : ballStep p signs (some (c, s)) i = none := by
        simp [ballStep, ok.1]
      have skip : select M p signs (some (c, n)) i = none := by simp [select, e]
      rw [failed, skip]
      clear ih
      induction xs <;> simp [List.foldl, ballStep, select, *]
    | some k =>
      rw [e] at ok
      have pass : ¬i < indexByte M k := by rw [← ok.1]; exact Nat.not_lt.mpr ok.2.1
      have next := ih (place p signs c i (candidate i s).1) (candidate i s).2 (k+1) ok.2.2
      simp [ballStep, select, pass, e, ok.1, place] at next ⊢
      exact next

theorem ball_eq (p : MlDsa.Params) (M : ByteArray) :
    MlDsa.SampleInBall p M = ball p M := by
  have signs := squeeze_view (by decide) (by decide) (MlShake.H_absorb M) 8
  rw [ball_loop]
  dsimp only
  rw [signs.1, bits_eq]
  exact ball_fold M p _ _ _ _ 8 signs.2

private theorem select_size (M : ByteArray) (p : MlDsa.Params) (signs : Array Nat)
    (xs : List Nat) (a : Option (MlDsa.IntPoly × Nat))
    (ha : ∀ v ∈ a, v.1.size = 256) :
    ∀ v ∈ xs.foldl (select M p signs) a, v.1.size = 256 := by
  induction xs generalizing a with
  | nil => exact ha
  | cons i xs ih =>
    apply ih
    cases a with
    | none => simp [select]
    | some v =>
      have hv := ha v rfl
      cases e : firstIndex M i v.2 122 <;> simp [select, e, hv]

/-- A successful draw supplies a complete polynomial to the forward transform. -/
theorem ball_size (p : MlDsa.Params) (M : ByteArray) (c : MlDsa.IntPoly)
    (hc : ball p M = some c) : c.size = 256 := by
  obtain ⟨v, hv, rfl⟩ := Option.map_eq_some_iff.mp hc
  exact select_size M p _ _ _ (by simp) v hv

end SafeVote.Sig.MlSpec
