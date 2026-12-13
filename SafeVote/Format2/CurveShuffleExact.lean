import SafeVote.Format2.CurveShuffle

/-! Bind a successful diagnostic run to the supplied proof commitment and
the statement reconstructed from both matrices and the derived generators. -/
namespace SafeVote.Format2.CurveShuffle
open Profile Cbor
open ShuffleTranscript (Rows Context statement)

theorem readProof_ok {n w pin chunks proof} (ok : readProof n w pin chunks = .ok proof) :
    chunks = [⟨0,ShuffleProof.encode proof.val⟩] ∧
    Log.leafHash (ShuffleProof.encode proof.val) = pin.val ∧
    ShuffleProof.CurveValid n w proof.val := by
  unfold readProof at ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  split at ok
  · rename_i chunk
    obtain ⟨_,bounds,ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_,root,ok⟩ := Checked.bind_ok.mp ok
    have index := Checked.require_ok.mp bounds
    simp only [Bool.and_eq_true, beq_iff_eq] at index
    have digest := beq_iff_eq.mp (Checked.require_ok.mp root)
    split at ok
    · rename_i b h
      cases Checked.pure_ok.mp ok
      have bytes := (ShuffleProof.readCurve_ok h).1
      exact ⟨by simp only [← bytes, ← index.1.1], by simpa only [← bytes] using digest,
        (ShuffleProof.readCurve_ok h).2.2⟩
    · exact (Checked.throw_ne_ok ok).elim
  · exact (Checked.throw_ne_ok ok).elim

def Accepted (dst : Bytes) (c : Context) (prior next : Rows) (claimed : List Bytes)
    (pin : Digest) (chunks : List ShuffleTransport.Chunk) : Prop :=
  ∃ n w b t,
    ShuffleTranscript.bounded prior next = .ok (n,w) ∧
    chunks = [⟨0, ShuffleProof.encode b⟩] ∧ Log.leafHash (ShuffleProof.encode b) = pin.val ∧
    ShuffleProof.CurveValid n w b ∧ generators dst c n = .ok claimed ∧
    CurveShuffleCommitments.reconstruct prior next c.key claimed
      (batchFor (statement c claimed prior next) b) b = .ok t ∧
    num b.challenge = challengeFor (statement c claimed prior next) b t

theorem verify_ok {dst c prior next claimed pin chunks}
    (ok : verify dst c prior next claimed pin chunks = .ok ()) :
    Accepted dst c prior next claimed pin chunks := by
  unfold verify at ok
  obtain ⟨⟨n,w⟩,sized,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨b,read,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨gs,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,compared,verified⟩ := Checked.bind_ok.mp ok
  have bytes := readProof_ok read
  have same := beq_iff_eq.mp (Checked.require_ok.mp compared)
  subst claimed
  unfold verifyChecked at verified
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp verified
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨t,reconstructed,ok⟩ := Checked.bind_ok.mp ok
  exact ⟨n,w,b.val,t,sized,bytes.1,bytes.2.1,bytes.2.2,gs.property,reconstructed,
    beq_iff_eq.mp (Checked.require_ok.mp ok)⟩

end SafeVote.Format2.CurveShuffle
