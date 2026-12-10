import SafeVote.Log.Policy
import SafeVote.Log.Sound
import SafeVote.Profile.SharedIndices

/-! # What an accepted checkpoint establishes

`verifyCheckpoint` is a check. These statements say what its acceptance
implies: which signatures were verified, how the witnesses of two accepted
checkpoints must overlap, and what two accepted checkpoints linked by a
consistency proof say about the entries. They do not say that a signature
cannot be forged or that a collision cannot be found. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes)

theorem check_ok {α : Type} {ok : Bool} {reason : String} {next : Except String α} {v : α}
    (h : check ok reason next = .ok v) : ok = true ∧ next = .ok v := by
  unfold check at h
  split at h
  · next hok => exact ⟨hok, h⟩
  · cases h

/-! ## Every part of a signature must verify -/

/-- The slices of a key and a signature follow the schemes of the type in
    order: no part is left out. -/
theorem slices_schemes (parts : List Scheme) (key signature : Bytes) :
    (slices parts key signature).map (·.1) = parts := by
  exact Sig.slices_schemes parts key signature

/-- A key and a signature are accepted for a type only if the type has a part,
    both have the size the parts fix, and every part's scheme verifies its own
    slice of the key and of the signature. -/
theorem partsOK_all {t : SigType} {key message signature : Bytes}
    (h : partsOK t key message signature = true) :
    t.parts ≠ [] ∧ key.size = t.keySize ∧ signature.size = t.signatureSize ∧
      ∀ part ∈ slices t.parts key signature,
        part.1.verify part.2.1 message part.2.2 = true := by
  simp only [partsOK, Sig.Scheme.all, Bool.and_eq_true, Bool.not_eq_true', List.isEmpty_eq_false_iff, beq_iff_eq,
    List.all_eq_true] at h
  exact ⟨h.1.1.1, h.1.1.2, h.1.2, h.2⟩

/-- A one-scheme log line must pass the scheme on the complete, unsliced inputs.
    This applies both to assigned types and to the format 2 composite. -/
theorem single_verified {id : Bytes} {form : Form} {s : Scheme} {key m signature : Bytes}
    (h : partsOK ⟨id, form, [s]⟩ key m signature = true) :
    s.verify key m signature = true := by
  obtain ⟨_, hk, hs, all⟩ := partsOK_all h
  simp [SigType.keySize, SigType.signatureSize] at hk hs
  have ok := all _ (List.mem_cons_self ..)
  simpa [← hk, ← hs] using ok

/-- Acceptance of the §7.4 type requires the fixed-width RFC 10073 verifier
    under the checkpoint context, including both of its component checks. -/
theorem checkpoint_verified {key m signature : Bytes}
    (h : partsOK checkpointType key m signature = true) :
    Sig.verify (.composite checkpointAlgorithm) key m signature checkpointContext = true :=
  single_verified (s := checkpointScheme) h

/-- A signature line is accepted for a key only under a time for which every
    part of the key's type verifies the message of the type's form. -/
theorem lineOK_parts {name : Bytes} {key : Key} {c : Checkpoint} {text signature : Bytes}
    (h : lineOK name key c text signature = true) :
    ∃ time body, ∀ part ∈ slices key.type.parts key.material body,
      part.1.verify part.2.1 (message key.type.form name time c text) part.2.2 = true := by
  unfold lineOK at h
  split at h
  · obtain ⟨time, -, hparts⟩ := (Option.any_eq_true _ _).mp h
    exact ⟨time, _, (partsOK_all hparts).2.2.2⟩
  · exact ⟨0, _, (partsOK_all h).2.2.2⟩

/-! ## What acceptance implies -/

/-- A format 2 acceptance is an acceptance under its pinned policy, so the
    same inclusion and quorum results apply without trusting a new verifier. -/
theorem verify_of_trust {t : CheckpointTrust} {note : Bytes} {v : Verified}
    (h : t.verify note = .ok v) :
    t.ok = true ∧ verifyCheckpoint t.policy note = .ok v := by
  cases valid : t.ok <;> cases hv : verifyCheckpoint t.policy note <;>
    simp [CheckpointTrust.verify, valid, hv, Except.mapError, bind, Except.bind,
      throw, throwThe, MonadExceptOf.throw] at h ⊢
  exact h

/-- Witness `i` of the policy cosigned the checkpoint `c` of a note: the witness
    has a key, and for every one of its keys the note carries a line with the
    witness's name and that key's ID whose signature verifies. -/
def Cosigned (p : Policy) (note : Bytes) (c : Checkpoint) (i : Nat) : Prop :=
  ∃ n w, readNote note = some n ∧ p.witnesses[i]? = some w ∧ w.keys ≠ [] ∧
    ∀ key ∈ w.keys, ∃ line ∈ n.lines, line.name = w.name ∧
      line.id = keyId w.name key.type key.material ∧
      lineOK w.name key c n.text line.signature = true

theorem cosigners_nodup (p : Policy) (c : Checkpoint) (text : Bytes) (lines : List Line) :
    (cosigners p c text lines).Nodup := List.Pairwise.filter _ List.nodup_range

theorem cosigners_lt {p : Policy} {c : Checkpoint} {text : Bytes} {lines : List Line} {i : Nat}
    (h : i ∈ cosigners p c text lines) : i < p.witnesses.length :=
  List.mem_range.mp (List.mem_filter.mp h).1

private theorem signed_lines {s : Signer} {c : Checkpoint} {text : Bytes} {lines : List Line}
    (h : s.signed c text lines = true) :
    s.keys ≠ [] ∧ ∀ key ∈ s.keys, ∃ line ∈ lines, line.name = s.name ∧
      line.id = keyId s.name key.type key.material ∧
      lineOK s.name key c text line.signature = true := by
  simp only [Signer.signed, Bool.and_eq_true, Bool.not_eq_true', List.isEmpty_eq_false_iff,
    List.all_eq_true] at h
  refine ⟨h.1, fun key hkey => ?_⟩
  obtain ⟨line, hline, hok⟩ := (Option.any_eq_true _ _).mp (h.2 key hkey)
  have hfound := List.find?_some hline
  simp only [Bool.and_eq_true, beq_iff_eq] at hfound
  exact ⟨line, List.mem_of_find?_eq_some hline, hfound.1, hfound.2, hok⟩

/-- A signed checkpoint that was read is a note that reads and whose text
    reads as the checkpoint. -/
theorem readSigned_ok {note : Bytes} {n : Note} {c : Checkpoint}
    (h : readSigned note = some (n, c)) :
    readNote note = some n ∧ readCheckpoint n.text = some c := by
  unfold readSigned at h
  split at h
  · cases h
  · next m hm =>
    split at h
    · cases h
    · next d hd =>
      split at h
      · obtain ⟨rfl, rfl⟩ := Prod.mk.inj (Option.some.inj h)
        exact ⟨hm, hd⟩
      · cases h

/-- An accepted checkpoint is the checkpoint of the note, for the policy's log,
    signed by every key of the log, with the witnesses that signed as its
    cosigners and at least `threshold` of them. -/
theorem verifyCheckpoint_ok {p : Policy} {note : Bytes} {v : Verified}
    (h : verifyCheckpoint p note = .ok v) :
    ∃ n, readNote note = some n ∧ readCheckpoint n.text = some v.checkpoint ∧
      v.checkpoint.origin = p.origin ∧ p.log.signed v.checkpoint n.text n.lines = true ∧
      v.cosigners = cosigners p v.checkpoint n.text n.lines ∧
      p.threshold ≤ v.cosigners.length := by
  unfold verifyCheckpoint at h
  obtain ⟨-, h⟩ := check_ok h
  split at h
  · cases h
  · next n c hread =>
    obtain ⟨hn, hc⟩ := readSigned_ok hread
    obtain ⟨horigin, h⟩ := check_ok h
    obtain ⟨hlog, h⟩ := check_ok h
    obtain ⟨-, h⟩ := check_ok h
    obtain ⟨hquorum, h⟩ := check_ok h
    cases h
    exact ⟨n, hn, hc, eq_of_beq horigin, hlog, rfl, of_decide_eq_true hquorum⟩

/-- **The log signed.** An accepted checkpoint carries, for every key of the
    log, a line with the log's name and that key's ID whose signature verifies. -/
theorem log_signed {p : Policy} {note : Bytes} {v : Verified}
    (h : verifyCheckpoint p note = .ok v) :
    ∃ n, readNote note = some n ∧ p.log.keys ≠ [] ∧
      ∀ key ∈ p.log.keys, ∃ line ∈ n.lines, line.name = p.log.name ∧
        line.id = keyId p.log.name key.type key.material ∧
        lineOK p.log.name key v.checkpoint n.text line.signature = true := by
  obtain ⟨n, hn, -, -, hlog, -, -⟩ := verifyCheckpoint_ok h
  exact ⟨n, hn, signed_lines hlog⟩

/-- **Every counted witness signed with every key.** -/
theorem cosigner_signed {p : Policy} {note : Bytes} {v : Verified}
    (h : verifyCheckpoint p note = .ok v) {i : Nat} (hi : i ∈ v.cosigners) :
    Cosigned p note v.checkpoint i := by
  obtain ⟨n, hn, -, -, -, hcosigners, -⟩ := verifyCheckpoint_ok h
  rw [hcosigners] at hi
  obtain ⟨w, hw, hsigned⟩ := (Option.any_eq_true _ _).mp (List.mem_filter.mp hi).2
  exact ⟨n, w, hn, hw, signed_lines hsigned⟩

/-- **A quorum is a quorum.** The cosigners of an accepted checkpoint are at
    least `threshold` different positions among the policy's witnesses. -/
theorem quorum_met {p : Policy} {note : Bytes} {v : Verified}
    (h : verifyCheckpoint p note = .ok v) :
    p.threshold ≤ v.cosigners.length ∧ v.cosigners.Nodup ∧
      ∀ i ∈ v.cosigners, i < p.witnesses.length := by
  obtain ⟨n, -, -, -, -, hcosigners, hquorum⟩ := verifyCheckpoint_ok h
  refine ⟨hquorum, ?_, fun i hi => ?_⟩
  · rw [hcosigners]
    exact cosigners_nodup ..
  · rw [hcosigners] at hi
    exact cosigners_lt hi

/-- **Two quorums intersect.** Two checkpoints accepted under one policy of `n`
    witnesses and threshold `k` have at least `2k - n` witnesses in common, and
    each of those cosigned both with every one of its keys. This is the
    counting of `Profile.shared_indices`. -/
theorem quorum_intersect {p : Policy} {note₁ note₂ : Bytes} {v₁ v₂ : Verified}
    (h₁ : verifyCheckpoint p note₁ = .ok v₁) (h₂ : verifyCheckpoint p note₂ = .ok v₂) :
    ∃ shared : List Nat, shared.Nodup ∧
      2 * p.threshold ≤ p.witnesses.length + shared.length ∧
      ∀ i ∈ shared, Cosigned p note₁ v₁.checkpoint i ∧ Cosigned p note₂ v₂.checkpoint i := by
  obtain ⟨hk₁, hnodup₁, hlt₁⟩ := quorum_met h₁
  obtain ⟨hk₂, hnodup₂, hlt₂⟩ := quorum_met h₂
  have hcount := SafeVote.Profile.shared_indices hnodup₁ hnodup₂ hlt₁ hlt₂
  refine ⟨v₁.cosigners.filter v₂.cosigners.contains, List.Pairwise.filter _ hnodup₁, by omega,
    fun i hi => ?_⟩
  obtain ⟨hi₁, hi₂⟩ := List.mem_filter.mp hi
  exact ⟨cosigner_signed h₁ hi₁, cosigner_signed h₂ (List.contains_iff_mem.mp hi₂)⟩

/-- With three of four witnesses, the earlier quorum, two accepted checkpoints
    share two witnesses. -/
theorem quorum_three_of_four {p : Policy} {note₁ note₂ : Bytes} {v₁ v₂ : Verified}
    (hn : p.witnesses.length = 4) (hk : p.threshold = 3)
    (h₁ : verifyCheckpoint p note₁ = .ok v₁) (h₂ : verifyCheckpoint p note₂ = .ok v₂) :
    ∃ i j : Nat, i ≠ j ∧ ∀ k : Nat, k = i ∨ k = j →
      Cosigned p note₁ v₁.checkpoint k ∧ Cosigned p note₂ v₂.checkpoint k := by
  obtain ⟨shared, hnodup, hcount, hboth⟩ := quorum_intersect h₁ h₂
  match shared, hnodup, hcount, hboth with
  | i :: j :: _, hnodup, _, hboth =>
    refine ⟨i, j, (List.pairwise_cons.mp hnodup).1 j (List.mem_cons_self ..), ?_⟩
    rintro k (rfl | rfl)
    · exact hboth k (List.mem_cons_self ..)
    · exact hboth k (List.mem_cons_of_mem _ (List.mem_cons_self ..))
  | [_], _, hcount, _ => simp at hcount; omega
  | [], _, hcount, _ => simp at hcount; omega

/-! ## What follows for the log -/

/-- **Two linked checkpoints commit to the same entries.** If two checkpoints
    are accepted under one policy and a consistency proof verifies from the
    first to the second, they are checkpoints of the same log, and every list of
    entries with the first checkpoint's size and tree hash is the start of every
    list of entries with the second's, or a collision is exhibited: between the
    larger tree and the check of the proof, or between the two trees of the
    first size. -/
theorem checkpoints_agree {p : Policy} {note₁ note₂ : Bytes} {v₁ v₂ : Verified}
    (h₁ : verifyCheckpoint p note₁ = .ok v₁) (h₂ : verifyCheckpoint p note₂ = .ok v₂)
    {proof : List Bytes}
    (hproof : verifyConsistency v₁.checkpoint.size v₂.checkpoint.size v₁.checkpoint.root
      v₂.checkpoint.root proof = true)
    {older newer : List Bytes}
    (ho : older.length = v₁.checkpoint.size) (hor : mth older = v₁.checkpoint.root)
    (hn : newer.length = v₂.checkpoint.size) (hnr : mth newer = v₂.checkpoint.root) :
    v₁.checkpoint.origin = v₂.checkpoint.origin ∧
      (newer.take v₁.checkpoint.size = older ∨
        CollideIn (mthInputs newer)
          (consistencyInputs v₁.checkpoint.size v₂.checkpoint.size v₁.checkpoint.root proof) ∨
        CollideIn (mthInputs (newer.take v₁.checkpoint.size)) (mthInputs older)) := by
  obtain ⟨-, -, -, horigin₁, -, -, -⟩ := verifyCheckpoint_ok h₁
  obtain ⟨-, -, -, horigin₂, -, -, -⟩ := verifyCheckpoint_ok h₂
  exact ⟨horigin₁.trans horigin₂.symm, consistent_prefix hproof ho hor hn hnr⟩

/-- An accepted append is between two checkpoints of one log whose consistency
    proof verifies, which is what `checkpoints_agree` asks for. -/
theorem verifyAppend_ok {older newer : Checkpoint} {proof : List Bytes}
    (h : verifyAppend older newer proof = .ok ()) :
    older.origin = newer.origin ∧
      verifyConsistency older.size newer.size older.root newer.root proof = true := by
  unfold verifyAppend at h
  obtain ⟨horigin, h⟩ := check_ok h
  obtain ⟨-, h⟩ := check_ok h
  obtain ⟨hproof, -⟩ := check_ok h
  exact ⟨eq_of_beq horigin, hproof⟩

/-- **Two checkpoints of one size.** If two checkpoints of the same size are
    accepted under one policy and the entries behind them differ, then their
    roots differ and at least `2k - n` witnesses cosigned both, each with every
    one of its keys; or a collision is exhibited between the two trees. -/
theorem conflicting_checkpoints {p : Policy} {note₁ note₂ : Bytes} {v₁ v₂ : Verified}
    (h₁ : verifyCheckpoint p note₁ = .ok v₁) (h₂ : verifyCheckpoint p note₂ = .ok v₂)
    {entries₁ entries₂ : List Bytes}
    (hl₁ : entries₁.length = v₁.checkpoint.size) (hr₁ : mth entries₁ = v₁.checkpoint.root)
    (hl₂ : entries₂.length = v₂.checkpoint.size) (hr₂ : mth entries₂ = v₂.checkpoint.root)
    (hsize : v₁.checkpoint.size = v₂.checkpoint.size) (hdiff : entries₁ ≠ entries₂) :
    (v₁.checkpoint.root ≠ v₂.checkpoint.root ∧
      ∃ shared : List Nat, shared.Nodup ∧
        2 * p.threshold ≤ p.witnesses.length + shared.length ∧
        ∀ i ∈ shared, Cosigned p note₁ v₁.checkpoint i ∧ Cosigned p note₂ v₂.checkpoint i) ∨
      CollideIn (mthInputs entries₁) (mthInputs entries₂) := by
  by_cases hroot : v₁.checkpoint.root = v₂.checkpoint.root
  · rcases mth_injective (xs := entries₁) (ys := entries₂) (hl₁.trans (hsize.trans hl₂.symm))
      (hr₁.trans (hroot.trans hr₂.symm)) with hsame | hc
    · exact absurd hsame hdiff
    · exact .inr hc
  · exact .inl ⟨hroot, quorum_intersect h₁ h₂⟩

/-- **A receipt fixes its entry.** An accepted receipt carries an entry no
    longer than a log entry may be and an accepted checkpoint, and in every
    list of entries with that checkpoint's size and tree hash the receipt's
    entry stands at the receipt's index, or a collision is exhibited between
    that tree and the check of the receipt. -/
theorem receipt_sound {p : Policy} {entry : Bytes} {index : Nat} {proof : List Bytes}
    {note : Bytes} {v : Verified} (h : verifyReceipt p entry index proof note = .ok v) :
    entry.size ≤ maxEntryBytes ∧ verifyCheckpoint p note = .ok v ∧
      ∀ entries : List Bytes, entries.length = v.checkpoint.size →
        mth entries = v.checkpoint.root →
        entries[index]? = some entry ∨
          CollideIn (mthInputs entries)
            (leafInput entry ::
              inclusionInputs index v.checkpoint.size (leafHash entry) proof) := by
  unfold verifyReceipt at h
  obtain ⟨hsize, h⟩ := check_ok h
  split at h
  · cases h
  · next accepted haccepted =>
    obtain ⟨hinclusion, h⟩ := check_ok h
    cases h
    exact ⟨of_decide_eq_true hsize, haccepted,
      fun entries hlen hroot => inclusion_entry hinclusion entries hlen hroot⟩

end SafeVote.Log
