import SafeVote.Format2.ShuffleHash

/-! Integer shuffle equations for the separate, chunk-committed proof reader.
The caller authenticates the stage context, input and output attachments.
The ordinary row verifier retains its own signed wire format and limits. -/
namespace SafeVote.Format2.ShuffleLarge
open Profile ShuffleTranscript

private def pointOK (b : Bytes) := b.size == 512 && PublicProof.publicMember (num b)
private def scalarOK (b : Bytes) := b.size == 32 && decide (num b < q)

/-- Supply the same typed evidence as the file reader to callers that already
hold an unpacked body. Reject a malformed shape or scalar before exponentiating. -/
private def checkBody (n w : Nat) (b : ShuffleProof.Body) :
    Check (PLift (ShuffleProof.Valid n w b)) := do
  if pos : 0 < n ∧ 0 < w then
    if counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
        b.links.length = n ∧ b.permuted.length = n then
      if sc : [[b.challenge,b.sum,b.product,b.weighted], b.columns,b.links,b.permuted].all
          (fun xs => xs.all scalarOK) then
        if pts : [b.permutation,b.chain].all (fun xs => xs.all pointOK) then
          return ⟨⟨pos, counts, by
            intro xs hx x h
            simpa [pointOK, PublicProof.publicMember] using
              List.all_eq_true.mp (List.all_eq_true.mp pts xs hx) x h, by
            intro xs hx x h
            simpa [scalarOK] using List.all_eq_true.mp (List.all_eq_true.mp sc xs hx) x h⟩⟩
  throw "proof.shuffle"

private def dimensions (prior next : Rows) : Check (Nat × Nat) := do
  let first :: _ := prior | throw "proof.shuffle"
  let n := prior.length
  let w := first.length
  require (n ≤ 50000 && w ≤ 256) "limits.exceeded"
  require (w > 0 && next.length == n && prior.all (fun r => r.length == w) &&
    next.all (fun r => r.length == w)) "proof.shuffle"
  return (n,w)

private def equations (c : Context) (prior next : Rows) (b : ShuffleProof.Body) (n : Nat) :
    Check Unit := do
  require (c.mixer > 0 && pointOK c.key && num c.key != 1) "proof.shuffle"
  let rowOK := fun (r : ShuffleCommitments.Row) => r.all fun (a,d) => pointOK a && pointOK d
  require (prior.all rowOK && next.all rowOK) "proof.shuffle"
  let gs ← generatorsWithin 50000 c n
  let batch := ShuffleHash.batchFor c gs prior next b
  let t ← ShuffleCommitments.reconstruct prior next c.key gs b batch
  require (num b.challenge == ShuffleHash.challengeFor c gs prior next b t) "proof.shuffle"

/-- A reader that checked point membership, canonical widths, response
bounds and all five vector counts can pass its evidence directly. -/
def verifyChecked (c : Context) (prior next : Rows) (body : ShuffleProof.Body) (n w : Nat)
    (_valid : ShuffleProof.Valid n w body) : Check Unit := do
  let dims ← dimensions prior next
  require (dims == (n,w)) "proof.shuffle"
  equations c prior next body n

/-- Verify an unpacked body without assuming the checks of any file reader. -/
def verify (c : Context) (prior next : Rows) (body : ShuffleProof.Body) : Check Unit := do
  let (n,w) ← dimensions prior next
  let _ ← checkBody n w body
  equations c prior next body n

/-- Every accepted buffered or file-checked proof satisfies the original
Fiat–Shamir equation over precisely these context bytes and both ordered matrices. -/
def Accepted (c : Context) (prior next : Rows) (b : ShuffleProof.Body) (n w : Nat) : Prop :=
  ShuffleProof.Valid n w b ∧ dimensions prior next = .ok (n,w) ∧
  ∃ gs t, generatorsWithin 50000 c n = .ok gs ∧
    ShuffleCommitments.reconstruct prior next c.key gs b (ShuffleTranscript.batchFor
      (statement c gs prior next) b) = .ok t ∧
    num b.challenge = ShuffleTranscript.challengeFor (statement c gs prior next) b t

private theorem equations_ok {c prior next b n} (ok : equations c prior next b n = .ok ()) :
    ∃ gs t, generatorsWithin 50000 c n = .ok gs ∧
      ShuffleCommitments.reconstruct prior next c.key gs b
        (ShuffleTranscript.batchFor (statement c gs prior next) b) = .ok t ∧
      num b.challenge = ShuffleTranscript.challengeFor (statement c gs prior next) b t := by
  unfold equations at ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨gs,derived,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨t,reconstructed,ok⟩ := Checked.bind_ok.mp ok
  rw [ShuffleHash.batchFor_exact] at reconstructed
  have same := Checked.require_ok.mp ok
  rw [ShuffleHash.challengeFor_exact, beq_iff_eq] at same
  exact ⟨gs,t,derived,reconstructed,same⟩

theorem verify_exact {c prior next b} (ok : verify c prior next b = .ok ()) :
    ∃ n w, Accepted c prior next b n w := by
  unfold verify at ok
  obtain ⟨⟨n,w⟩,dims,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨valid,_,ok⟩ := Checked.bind_ok.mp ok
  exact ⟨n,w,valid.down,dims,equations_ok ok⟩

theorem verifyChecked_exact {c prior next b n w} (valid : ShuffleProof.Valid n w b)
    (ok : verifyChecked c prior next b n w valid = .ok ()) : Accepted c prior next b n w := by
  unfold verifyChecked at ok
  obtain ⟨dims,sized,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,eq,ok⟩ := Checked.bind_ok.mp ok
  have same := Checked.require_ok.mp eq
  rw [beq_iff_eq] at same
  exact ⟨valid,same ▸ sized,equations_ok ok⟩

end SafeVote.Format2.ShuffleLarge
