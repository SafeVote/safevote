import SafeVote.Format2.OpenPlaintext
import SafeVote.Format2.ShuffleOpening

/-! # From checked plaintext chunks to a complete sequence of openings

The final shuffle rows and the reported ballots share a position, even when
their values repeat. The existential witnesses name the chunk and its local
row so downstream proofs can recover signed marks and guardian factors. -/
namespace SafeVote.Format2.OpenAlignment
open Profile ShuffleOpening

private theorem from_positions {α β : Type} {R : α → β → Prop} {xs : List α} {ys : List β}
    (size : xs.length = ys.length)
    (located : ∀ (i : Nat) x y, xs[i]? = some x → ys[i]? = some y → R x y) : Aligned R xs ys := by
  induction xs generalizing ys with
  | nil => cases ys <;> simp_all [Aligned.nil]
  | cons x xs ih =>
    cases ys with
    | nil => simp at size
    | cons y ys =>
      exact .cons (located 0 x y rfl rfl)
        (ih (by simpa using size) (fun i a b left right => located (i+1) a b left right))

private theorem join {α β : Type} {R : α → β → Prop} {as cs : List α} {bs ds : List β}
    (left : Aligned R as bs) (right : Aligned R cs ds) : Aligned R (as ++ cs) (bs ++ ds) := by
  induction left with
  | nil => exact right
  | cons pair _ ih => exact .cons pair ih

private theorem flatten {α β γ δ : Type} {rows : α → List γ} {ballots : β → List δ}
    {R : γ → δ → Prop} {xs : List α} {ys : List β}
    (h : Aligned (fun x y => Aligned R (rows x) (ballots y)) xs ys) :
    Aligned R (xs.flatMap rows) (ys.flatMap ballots) := by
  induction h with
  | nil => exact .nil
  | cons pair _ ih => exact join pair ih

/-- Each final-stage ciphertext row and reported ballot occupy the same
    flattened position and refer to the exact row checked in its signed chunk. -/
theorem checkBodies_aligned {code root keys threshold stage layout tables bodies}
    (h : OpenPlaintext.checkBodies code root keys threshold stage layout tables bodies = .ok ()) :
    Aligned (fun cells ballot => ∃ k r,
      ∃ e : OpenPlaintext.RowAt code root keys stage layout tables k r ballot, e.row.toList = cells)
      (stage.chunks.toList.flatMap fun chunk => chunk.toList.map Array.toList)
      (bodies.toList.flatMap fun body => body.ballots.val) := by
  have sizes : bodies.size = stage.chunks.size := by
    unfold OpenPlaintext.checkBodies at h
    obtain ⟨_,_,rest⟩ := Checked.bind_ok.mp h
    obtain ⟨_,_,rest⟩ := Checked.bind_ok.mp rest
    obtain ⟨_,guard,_⟩ := Checked.bind_ok.mp rest
    have yes := Checked.require_ok.mp guard
    exact beq_iff_eq.mp (Bool.and_eq_true_iff.mp yes).2
  apply flatten
  apply from_positions (by simpa using sizes.symm)
  intro k rows body hr hb
  have rowsAt : stage.chunks[k]? = some rows := by simpa using hr
  have bodyAt : bodies[k]? = some body := by simpa using hb
  have length := OpenPlaintext.chunk_length h rowsAt bodyAt
  apply from_positions (by simpa using length)
  intro r cells ballot hc atBallot
  obtain ⟨e⟩ := OpenPlaintext.row_at h bodyAt atBallot
  refine ⟨k,r,e,?_⟩
  have same := Option.some.inj (e.chunkAt.symm.trans rowsAt)
  simpa [List.getElem?_map,← same,e.rowAt] using hc

end SafeVote.Format2.OpenAlignment
