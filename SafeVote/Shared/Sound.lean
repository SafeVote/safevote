import SafeVote.Shared.Check
import SafeVote.Shared.Bit
import SafeVote.Shared.Bounds
import SafeVote.Shared.Aggregate

/-! Arithmetic of the shared-opening proposal. Authentication, a common
    counted set and private mask preparation are inputs to this theorem.
    In particular, no commitment binding or discrete-log hardness is assumed. -/

namespace SafeVote.Shared
open SafeVote.Profile SafeVote.Profile.Interpolation

variable {q : Nat} [NeZero q]

/-- Private inputs in the proof. Shares come from the authenticated envelopes
    and can be arbitrary, including on every counted ballot. The voter does
    not supply the guardians' masking polynomials. -/
structure Inputs (q : Nat) where
  share : Nat → Nat → Nat → Fin q
  blind : Nat → Nat → Poly q
  product : Nat → Nat → List (Fin q)
  budget : Nat → List (Fin q)

/-- Honest guardians use the very same share in their four replies. They
    hold evaluations of consistent masks. No behavior is prescribed at
    any other index. -/
structure Honest (p : Contest) (r : Publication q) (a : Inputs q)
    (good : List Nat) (d : Nat → Nat → Fin q) : Prop where
  prime : Prime q
  included : ∀ i ∈ good, i ∈ p.guardians
  distinct : good.Nodup
  separated : Separated (Fin.ofNat q) d good
  quorum : 2*p.k-1 ≤ good.length
  blindDegree : ∀ b ∈ p.ballots, ∀ j ∈ p.columns, (a.blind b j).tail.length < p.k
  bitDegree : ∀ b ∈ p.ballots, ∀ j ∈ p.columns, (a.product b j).length < 2*p.k-1
  budgetDegree : ∀ b ∈ p.ballots, (a.budget b).length < p.k
  masked : ∀ b ∈ p.ballots, ∀ j ∈ p.columns, ∀ i ∈ good,
    (r.reply i).masked b j = a.share b j i + (a.blind b j).eval i
  bit : ∀ b ∈ p.ballots, ∀ j ∈ p.columns, ∀ i ∈ good,
    (r.reply i).bit b j = a.share b j i * (a.share b j i - 1) +
      value (0 :: a.product b j) (Fin.ofNat q i)
  budget : ∀ b ∈ p.ballots, ∀ i ∈ good, (r.reply i).budget b =
    total (fun j => a.share b j i) p.columns + value (0 :: a.budget b) (Fin.ofNat q i)
  sum : ∀ j ∈ p.marks, ∀ i ∈ good,
    (r.reply i).sum j = total (fun b => a.share b j i) p.ballots

/-- Reconstruction depends only on the input shares and honest indices.
    It uses no field of the published tally or of the masking polynomials. -/
def recover (good : List Nat) (d : Nat → Nat → Fin q) (s : Nat → Fin q) : Fin q :=
  total (fun i => weight (Fin.ofNat q) d i good * s i) good

variable {p : Contest} {r : Publication q} {a : Inputs q}
  {good : List Nat} {d : Nat → Nat → Fin q}

theorem recover_eval (distinct : good.Nodup) (sep : Separated (Fin.ofNat q) d good)
    (s : Nat → Fin q) (poly : Poly q) (degree : poly.tail.length < good.length)
    (agree : ∀ i ∈ good, poly.eval i = s i) : recover good d s = poly.c := by
  unfold recover
  apply Eq.trans _ (interpolation _ _ distinct sep poly.c poly.tail degree)
  exact total_congr fun i hi => congrArg (weight _ _ i good * ·) (agree i hi).symm

/-- Characterize an accepted ballot directly in terms of the delivered shares. -/
theorem share_sound (h : Honest p r a good d) (ok : Accepted p r)
    {b j : Nat} (hb : b ∈ p.ballots) (hj : j ∈ p.columns) :
    let v := recover good d (a.share b j)
    v = (r.masked b j).c - (a.blind b j).c ∧ (v = 0 ∨ v = 1) := by
  obtain ⟨⟨degree, masked⟩, zero, bound, residual⟩ := (ok.2.1 b hb).1 j hj
  have agree (i : Nat) (hi : i ∈ good) :=
    (masked i (h.included i hi)).trans (h.masked b hb j hj i hi)
  have unmask : recover good d (a.share b j) = (r.masked b j).c - (a.blind b j).c := by
    obtain ⟨es, size, diff⟩ := sub_polynomial (r.masked b j).c (a.blind b j).c
      (r.masked b j).tail (a.blind b j).tail
    have length := h.quorum
    have blind := h.blindDegree b hb j hj
    refine recover_eval h.distinct h.separated _ ⟨_, es⟩ (by dsimp; omega) ?_
    intro i hi
    unfold Poly.eval at *
    dsimp only
    rw [diff, agree i hi]
    grind
  refine ⟨unmask, ?_⟩
  rw [unmask]
  refine bit_sound p.k _ d _ _ _ _ _ _ _ (a.share b j) (bit_of_product_zero h.prime)
    h.distinct h.separated h.quorum degree (h.blindDegree b hb j hj)
    (h.bitDegree b hb j hj) bound agree ?_
  intro i hi
  have test := (residual i (h.included i hi)).trans (h.bit b hb j hj i hi)
  unfold Poly.eval at test
  rw [zero] at test
  exact test.symm

/-- Every ballot's marks and slack have the declared sum, in the field. -/
theorem budget_eq (h : Honest p r a good d) (ok : Accepted p r)
    {b : Nat} (hb : b ∈ p.ballots) :
    total (fun j => recover good d (a.share b j)) p.columns = Fin.ofNat q p.limit := by
  obtain ⟨cells, constant, degree, budget⟩ := ok.2.1 b hb
  obtain ⟨tail, size, diff⟩ := sub_polynomial (r.budget b).c 0 (r.budget b).tail (a.budget b)
  have enough := h.quorum
  have small := h.budgetDegree b hb
  rw [total_congr (g := fun j => (r.masked b j).c - (a.blind b j).c)
    (fun j hj => (share_sound h ok hb hj).1), ← constant]
  symm
  refine aggregate_sound (k := p.k) (s := a.share b) (cs := fun j => (r.masked b j).tail)
    (ms := fun j => (a.blind b j).tail) (ts := tail) h.distinct h.separated
    (by omega) (fun j hj => ⟨(cells j hj).1.1, h.blindDegree b hb j hj⟩)
    (fun j hj i hi => ((cells j hj).1.2 i (h.included i hi)).trans (h.masked b hb j hj i hi))
    (by omega) ?_
  intro i hi
  have eq := (budget i (h.included i hi)).trans (h.budget b hb i hi)
  unfold Poly.eval at eq
  have difference := diff (Fin.ofNat q i)
  rw [show (r.budget b).c - 0 = (r.budget b).c by grind] at difference
  rw [difference, eq]
  grind

/-- Acceptance fixes an ordinary integer sum for each option. Every counted
    ballot consists of bits and its number of selected options is bounded.
    No restriction on what the voter can compute enters the statement. -/
theorem check_sound (h : Honest p r a good d) (passed : check p r = true) :
    let v := fun b j => recover good d (a.share b j)
    (∀ b ∈ p.ballots, (∀ j ∈ p.columns, v b j = 0 ∨ v b j = 1) ∧
      (p.marks.map fun j => (v b j).val).sum ≤ p.limit) ∧
    ∀ j ∈ p.marks, (r.sum j).c.val = (p.ballots.map fun b => (v b j).val).sum := by
  have ok : Accepted p r := of_decide_eq_true passed
  obtain ⟨_, _, _, _, _, _, _, _, lt, width, turnout⟩ := ok.1
  have bits := fun b hb j hj => (share_sound h ok (b := b) (j := j) hb hj).2
  refine ⟨fun b hb => ⟨bits b hb, limit_sound p.marks p.slack
    (fun j => recover good d (a.share b j)) p.limit (bits b hb) width lt (budget_eq h ok hb)⟩, ?_⟩
  intro j hj
  have col : j ∈ p.columns := List.mem_append_left _ hj
  obtain ⟨degree, sum⟩ := ok.2.2 j hj
  have n := h.quorum
  have totals := aggregate_sound (k := p.k) (ids := p.ballots) (s := fun b => a.share b j)
    (c := fun b => (r.masked b j).c) (cs := fun b => (r.masked b j).tail)
    (m := fun b => (a.blind b j).c) (ms := fun b => (a.blind b j).tail)
    (t := (r.sum j).c) (ts := (r.sum j).tail)
    h.distinct h.separated (by omega)
    (fun b hb => ⟨((ok.2.1 b hb).1 j col).1.1, h.blindDegree b hb j col⟩)
    (fun b hb i hi => (((ok.2.1 b hb).1 j col).1.2 i (h.included i hi)).trans
      (h.masked b hb j col i hi))
    degree (fun i hi => (sum i (h.included i hi)).trans (h.sum j hj i hi))
  dsimp only
  rw [totals, ← total_congr (f := fun b => recover good d (a.share b j))
    (fun b hb => (share_sound h ok hb col).1)]
  exact count_exact _ _ (fun b hb => bits b hb j col) turnout

/-- For honestly prepared coordinates, the delivered shares recover their
    original constants. There is no corresponding claim about a voter's intent
    if the device sent different shares. -/
theorem prepared_total (h : Honest p r a good d) (passed : check p r = true)
    {j : Nat} (option : j ∈ p.marks) (sent : Nat → Poly q)
    (bounded : ∀ b ∈ p.ballots, (sent b).tail.length < p.k)
    (delivered : ∀ b ∈ p.ballots, ∀ i ∈ good, (sent b).eval i = a.share b j i) :
    (r.sum j).c.val = (p.ballots.map fun b => (sent b).c.val).sum := by
  rw [(check_sound h passed).2 j option]
  apply congrArg List.sum
  apply List.map_congr_left
  intro b hb
  have small := bounded b hb
  have enough := h.quorum
  exact congrArg Fin.val
    (recover_eval h.distinct h.separated _ (sent b) (by omega) (delivered b hb))

end SafeVote.Shared
