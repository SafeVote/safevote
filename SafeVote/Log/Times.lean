import SafeVote.Log.Quorum

/-! # Authenticated signer times on a format 2 checkpoint

A time is the signer's POSIX-seconds claim about this specific tree. Neither
receipt time, clock accuracy nor the independence of two sources follows.
Recover the lines selected by the original verification, without rerunning
the signature schemes or treating additional note lines as evidence. -/
namespace SafeVote.Log
open Profile (Bytes)

structure WitnessTime where
  index : Nat
  name : Bytes
  signedAt : Nat

/-- The exact timestamp on a line verified with the pinned composite key.
    The subtree signature covers the signer, time, origin, size and root. -/
def SignedAt (n : Note) (c : Checkpoint) (name key : Bytes) (time : Nat) : Prop :=
  time ≤ maxNumber ∧ ∃ line ∈ n.lines, line.name = name ∧
    line.id = keyId name checkpointType key ∧ stamp line.signature = some time ∧
    Sig.verify (.composite checkpointAlgorithm) key
      (subtreeMessage name time c.origin 0 c.size c.root)
      (line.signature.extract 8 line.signature.size) checkpointContext = true

structure SignedTimes (t : CheckpointTrust) (note : Bytes) (v : Verified) where
  intakeSignedAt : Nat
  witnesses : List WitnessTime
  indices : witnesses.map WitnessTime.index = v.cosigners
  authenticated : ∃ n, readNote note = some n ∧ readCheckpoint n.text = some v.checkpoint ∧
    SignedAt n v.checkpoint t.origin t.intake intakeSignedAt ∧
    ∀ w ∈ witnesses, ∃ key, t.witnesses[w.index]? = some (w.name, key) ∧
      SignedAt n v.checkpoint w.name key w.signedAt

/-- Read the unique result of a successful lookup. The proof is erased. -/
private def found {α : Type} (o : Option α) (h : ∃ x, o = some x) :
    { x // o = some x } :=
  match o with
  | some x => ⟨x, rfl⟩
  | none => False.elim (by simp at h)

private def timeOf (n : Note) (c : Checkpoint) (name key : Bytes)
    (ok : (Signer.mk name [⟨checkpointType, key⟩]).signed c n.text n.lines = true) :
    { time // SignedAt n c name key time } :=
  let lookup := lineFor name ⟨checkpointType, key⟩ n.lines
  have accepted : lookup.any (fun l =>
      lineOK name ⟨checkpointType, key⟩ c n.text l.signature) = true := by
    simpa only [Signer.signed, List.all_cons, List.all_nil, Bool.and_true, List.isEmpty_cons,
      Bool.not_false, Bool.true_and, keySigned] using ok
  let l := found lookup (by obtain ⟨l, hl, _⟩ := (Option.any_eq_true _ _).mp accepted; exact ⟨l,hl⟩)
  have signed : (stamp l.val.signature).any (fun time =>
      partsOK checkpointType key (subtreeMessage name time c.origin 0 c.size c.root)
        (l.val.signature.extract 8 l.val.signature.size)) = true := by
    rw [l.property] at accepted
    exact accepted
  let time := found (stamp l.val.signature)
    (by obtain ⟨t, ht, _⟩ := (Option.any_eq_true _ _).mp signed; exact ⟨t,ht⟩)
  ⟨time.val, by
    have id := List.find?_some l.property
    simp only [Bool.and_eq_true, beq_iff_eq] at id
    refine ⟨?_, l.val, List.mem_of_find?_eq_some l.property, id.1, id.2, time.property, ?_⟩
    · have st := time.property
      simp only [stamp] at st
      split at st
      · cases st
      split at st
      · rw [← Option.some.inj st]
        assumption
      · cases st
    · rw [time.property] at signed
      exact checkpoint_verified signed⟩

private def witnessOf (t : CheckpointTrust) (n : Note) (c : Checkpoint) (i : Nat)
    (hi : i ∈ cosigners t.policy c n.text n.lines) :
    { w : WitnessTime // w.index = i ∧ ∃ key, t.witnesses[i]? = some (w.name, key) ∧
        SignedAt n c w.name key w.signedAt } :=
  have hw := (List.mem_filter.mp hi).2
  have valid : (t.witnesses[i]?).any (fun pair =>
      (Signer.mk pair.1 [⟨checkpointType, pair.2⟩]).signed c n.text n.lines) = true := by
    simp only [CheckpointTrust.policy, List.getElem?_map] at hw
    cases h : t.witnesses[i]? <;> rw [h] at hw <;> exact hw
  let pair := found t.witnesses[i]? (by
    obtain ⟨w, eq, _⟩ := (Option.any_eq_true _ _).mp valid
    exact ⟨w, eq⟩)
  let time := timeOf n c pair.val.1 pair.val.2 (by rw [pair.property] at valid; exact valid)
  ⟨⟨i, pair.val.1, time.val⟩, rfl, pair.val.2, pair.property, time.property⟩

/-- Total on verified checkpoints. Return every counted witness in policy
    order, including those beyond the required threshold. -/
def CheckpointTrust.times (t : CheckpointTrust) (note : Bytes) (v : Verified)
    (signed : t.verify note = .ok v) : SignedTimes t note v :=
  have ok := verifyCheckpoint_ok (verify_of_trust signed).2
  let n := found (readNote note) (by obtain ⟨n, hn, _⟩ := ok; exact ⟨n, hn⟩)
  have info : readCheckpoint n.val.text = some v.checkpoint ∧
      t.policy.log.signed v.checkpoint n.val.text n.val.lines = true ∧
      v.cosigners = cosigners t.policy v.checkpoint n.val.text n.val.lines := by
    obtain ⟨m, hm, hc, _, hl, hw, _⟩ := ok
    rw [Option.some.inj (n.property.symm.trans hm)]
    exact ⟨hc,hl,hw⟩
  let intake := timeOf n.val v.checkpoint t.origin t.intake info.2.1
  let atIndex := fun i : { i // i ∈ v.cosigners } =>
    witnessOf t n.val v.checkpoint i.val (info.2.2 ▸ i.property)
  ⟨intake.val, v.cosigners.attach.map (fun i => (atIndex i).val), by
    rw [List.map_map]
    exact (List.map_congr_left (fun i _ => (atIndex i).property.1)).trans
      (by simp), by
    refine ⟨n.val,n.property,info.1,intake.property,?_⟩
    intro w hw
    obtain ⟨i, _, rfl⟩ := List.mem_map.mp hw
    rw [(atIndex i).property.1]
    exact (atIndex i).property.2⟩

end SafeVote.Log
