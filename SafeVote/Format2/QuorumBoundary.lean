import SafeVote.Format2.CountRow

/-! # Record-signature threshold boundaries (§§5.2, 8.1, 10.1)

The threshold is a lower bound on the number of submitted record signatures.
Every submitted signer still has to occur in strict index order and verify on the
exact message under the key at that index. These are row-local results. Each
election must independently authenticate its definition, role rosters and rows.
-/
namespace SafeVote.Format2.QuorumBoundary
open Profile

variable {a b : Authorities.Block} {kind : String} {ctx msg : Bytes}
  {ss : List (UInt64 × Bytes)}

private theorem increasing_of_pairwise {xs : List UInt64} (h : xs.Pairwise (· < ·)) :
    Close.increasing xs = true := by
  induction xs with
  | nil => rfl
  | cons x xs ih =>
    cases xs with
    | nil => rfl
    | cons y ys =>
      have head := (List.pairwise_cons.mp h).1 y (by simp)
      have tail := ih (List.pairwise_cons.mp h).2
      simpa only [Close.increasing, Bool.and_eq_true, decide_eq_true_eq] using And.intro head tail

/-- The actual quorum checker accepts exactly a sufficient, strictly ordered list
    whose every member verifies, including those beyond the threshold. -/
theorem quorum_iff :
    (Close.quorum a kind ctx msg ss).isSome = true ↔
      Close.threshold a kind ≤ ss.length ∧ (ss.map Prod.fst).Pairwise (· < ·) ∧
      ∀ s ∈ ss, ∃ key, (Close.recordKeys a kind)[s.1.toNat]? = some key ∧
        Close.recordSignature ctx key msg s.2 = true := by
  constructor
  · intro ok
    let q := (Close.quorum a kind ctx msg ss).get ok
    exact ⟨q.enough, q.distinct, q.verified⟩
  · rintro ⟨enough, order, verified⟩
    unfold Close.quorum
    rw [dite_eq_left enough, dite_eq_left (increasing_of_pairwise order)]
    split
    · rfl
    next invalid =>
      apply False.elim (invalid _)
      apply List.all_eq_true.mpr
      intro s mem
      obtain ⟨key, atIndex, valid⟩ := verified s mem
      change (match (Close.recordKeys a kind)[s.1.toNat]? with
        | none => false | some k => Close.recordSignature ctx k msg s.2) = true
      rw [atIndex]
      exact valid

/-- Two declarations with the same ordered role keys and the same threshold
    comparison have identical quorum verdicts on a fixed signed statement. -/
theorem quorum_congr (keys : Close.recordKeys a kind = Close.recordKeys b kind)
    (size : Close.threshold a kind ≤ ss.length ↔ Close.threshold b kind ≤ ss.length) :
    (Close.quorum a kind ctx msg ss).isSome = (Close.quorum b kind ctx msg ss).isSome := by
  apply Bool.eq_iff_iff.mpr
  rw [quorum_iff, quorum_iff, keys, size]

theorem quorum_mono (keys : Close.recordKeys a kind = Close.recordKeys b kind)
    (lower : Close.threshold b kind ≤ Close.threshold a kind)
    (ok : (Close.quorum a kind ctx msg ss).isSome = true) :
    (Close.quorum b kind ctx msg ss).isSome = true := by
  obtain ⟨enough, order, allSigned⟩ := quorum_iff.mp ok
  exact quorum_iff.mpr ⟨Nat.le_trans lower enough, order, keys ▸ allSigned⟩

/-- A second signature at the same index can never count, even if both signatures verify. -/
theorem duplicate_refused (duplicate : ¬(ss.map Prod.fst).Nodup) :
    (Close.quorum a kind ctx msg ss).isSome = false := by
  apply Bool.eq_false_iff.mpr
  intro ok
  apply duplicate
  exact List.nodup_iff_pairwise_ne.mpr ((quorum_iff.mp ok).2.1.imp (fun less eq => by subst_vars; exact (UInt64.lt_irrefl _) less))

/-- Once the entry, fingerprints, requested close and preceding root match, the
    voting or canvass close verdict is precisely the quorum verdict for that role. -/
theorem close_boundary {version : UInt64} {code : Digest} {prior : List Bytes}
    {entry : LogEntry} {raw : Bytes} {body : Close.Body}
    (valid : Authorities.validate a = .ok ())
    (bound : Close.bind version code entry raw = .ok body)
    (known : body.kind.val = "voting" ∨ body.kind.val = "canvass")
    (ordered : Close.orderedPrints body.fingerprints = true) (expected : body.kind.val = kind)
    (root : body.size.toNat = prior.length ∧ body.root.val = Log.mth prior) :
    (Close.verifyWith a valid version code kind prior entry raw).isOk =
      (Close.quorum a kind Close.context (Close.signingInput version code body)
        body.signatures).isSome := by
  unfold Close.verifyWith
  split
  · next h => rw [bound] at h; contradiction
  · next b h =>
      cases h.symm.trans bound
      rw [dite_eq_left known, dite_eq_left ordered, dite_eq_left expected, dite_eq_left root]
      cases q : Close.quorum a kind Close.context (Close.signingInput version code body) body.signatures <;>
        rfl

/-- A bound sum count with ordered fingerprints uses the canvass record keys
    and count-row signature domain, independently of the witness threshold. -/
theorem count_boundary {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes}
    {body : CountRow.Body} (valid : Authorities.validate a = .ok ())
    (bound : CountRow.bind version code entry raw = .ok body)
    (ordered : Close.orderedPrints body.fingerprints = true) :
    (CountRow.verifyWith a valid version code entry raw).isOk =
      (Close.quorum a "canvass" CountRow.context (CountRow.signingInput version code body)
        body.signatures).isSome := by
  unfold CountRow.verifyWith
  split
  · next h => rw [bound] at h; contradiction
  · next b h =>
      cases h.symm.trans bound
      simp only [ordered, ↓reduceDIte]
      cases q : Close.quorum a "canvass" CountRow.context
        (CountRow.signingInput version code body) body.signatures <;> rfl

end SafeVote.Format2.QuorumBoundary
