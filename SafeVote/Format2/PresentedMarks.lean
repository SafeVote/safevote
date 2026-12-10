import SafeVote.Format2.DraftPresentation

/-! # From a named selection packet to a displayed option's mark

Proofs only. A renderer's checked option position must belong to the
same active definition and authorized contest as the resolved choices.
The statement ends at the marks passed to the integer ballot prover. -/
namespace SafeVote.Format2.DraftPresentation
open Profile Cbor

variable {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}

/-- Relate the exact canonical private packet to one cell of the resulting
    mark matrix. Both positions are canonical, independent of screen order. -/
theorem Position.packet {raw : Bytes} (p : Position c id) (m : DraftChoices.Mapped a raw)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c) :
    raw = ChoiceWire.codec.encode m.input ∧
    m.input.amendment = a.snapshot.binding.amendment ∧
    m.input.styleId = a.style.ballot.id ∧
    ∃ selected, m.input.choices[i]? = some (shape.id, selected) ∧
      selected.Nodup ∧ selected.length ≤ shape.votesAllowed ∧
      (m.marks[i]?.bind fun marks => marks[p.index]?) =
        some (if id ∈ selected then 1 else 0) := by
  obtain ⟨other, selected, declared, named, distinct, _, allowed, marks⟩ := m.aligned.atContest row
  have same := Option.some.inj (declared.symm.trans active)
  subst other
  refine ⟨(ChoiceWire.read_ok m.decoded).1, m.amendment, m.style, selected,
    named, distinct, allowed, ?_⟩
  rw [marks]
  exact p.mark selected

/-- For a fixed authorization, changing whether a displayed option was
    selected cannot produce the same matrix. Reordering selected names
    inside a contest is deliberately irrelevant. -/
theorem Position.distinguishes {left right : Bytes} (p : Position c id)
    (m : DraftChoices.Mapped a left) (n : DraftChoices.Mapped a right)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    {yes no : List Token}
    (first : m.input.choices[i]? = some (shape.id, yes))
    (second : n.input.choices[i]? = some (shape.id, no))
    (chosen : id ∈ yes) (omitted : id ∉ no) : m.marks ≠ n.marks := by
  obtain ⟨_, _, _, xs, hx, _, _, mx⟩ := p.packet m row active
  obtain ⟨_, _, _, ys, hy, _, _, my⟩ := p.packet n row active
  have ex := congrArg Prod.snd (Option.some.inj (hx.symm.trans first))
  have ey := congrArg Prod.snd (Option.some.inj (hy.symm.trans second))
  change xs = yes at ex
  change ys = no at ey
  intro equal
  rw [ex, ite_eq_left chosen, equal] at mx
  rw [ey, ite_eq_right omitted] at my
  exact absurd (Option.some.inj (mx.symm.trans my)) (by decide)

/-- A successful resolution uses precisely this matrix in the review
    action. The ordered pair at the same index in the sealing loop
    contains the requested shape and the selected option's bit. -/
theorem Position.atPreparation {raw : Bytes} (p : Position c id)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    (seed : Nonce.Seed) :
    DraftChoices.beginReview a seed raw = DraftSession.beginAuthorized a seed m.marks ∧
    ∃ selected marks, m.input.choices[i]? = some (shape.id, selected) ∧
      (a.snapshot.style.contests.zip m.marks)[i]? = some (shape, marks) ∧
      marks[p.index]? = some (if id ∈ selected then 1 else 0) := by
  constructor
  · unfold DraftChoices.beginReview
    rw [resolved]
  obtain ⟨_, _, _, selected, named, _, _, cell⟩ := p.packet m row active
  cases found : m.marks[i]? with
  | none => simp [found] at cell
  | some marks =>
    refine ⟨selected, marks, named, ?_, by simpa [found] using cell⟩
    change (a.style.ballot.contests.zip m.marks)[i]? = _
    simp [List.getElem?_zip_eq_some, row, found]

end SafeVote.Format2.DraftPresentation
