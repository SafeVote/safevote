import SafeVote.Format2.DraftSelection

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

/-- Every accepted interactive packet refers to a rendered view under
    this authorization and decodes back into the reordered input. -/
theorem packet_checked {request : DraftSelection.Request} {raw : Bytes}
    (ok : DraftSelection.packet a request = .ok raw) :
    ∃ view input, render a = .ok view ∧
      request.view = Hash.Sha256.Hex.encode (sha view) ∧
      request.rows.map ChoiceWire.Contest.contestId = a.style.order ∧
      ChoiceWire.read raw = .ok input ∧
      DraftSelection.reorder request.rows a.style.ballot.contests = .ok input.contests.val ∧
      input.styleId = a.style.ballot.id ∧ input.amendment = a.snapshot.binding.amendment := by
  unfold DraftSelection.packet at ok
  obtain ⟨view, rendered, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, same, ok⟩ := Profile.Checked.bind_ok.mp ok
  unfold DraftSelection.encode at ok
  obtain ⟨_, order, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨rows, reordered, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · rename_i bound
    let input : ChoiceWire.Input := ⟨a.snapshot.binding.amendment, a.style.ballot.id, ⟨rows, bound⟩⟩
    obtain ⟨_, limit, ok⟩ := Profile.Checked.bind_ok.mp ok
    have count : input.count ≤ 2048 := of_decide_eq_true (Profile.Checked.require_ok.mp limit)
    have encoded : ChoiceWire.codec.encode input = raw := Profile.Checked.pure_ok.mp ok
    rw [← encoded]
    exact ⟨view, input, rendered, eq_of_beq (Profile.Checked.require_ok.mp same),
      eq_of_beq (Profile.Checked.require_ok.mp order), ChoiceWire.read_encode input count, reordered, rfl, rfl⟩
  · cases ok

/-- A cell supplied to the sealing loop records membership in the original
    display-order request, even after conversion to the canonical packet. -/
theorem Position.interactive {request : DraftSelection.Request} {raw : Bytes}
    (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    (seed : Nonce.Seed) :
    DraftChoices.beginReview a seed raw = DraftSession.beginAuthorized a seed m.marks ∧
    ∃ r marks, request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      (a.snapshot.style.contests.zip m.marks)[i]? = some (shape, marks) ∧
      marks[p.index]? = some (if id ∈ r.selected.val then 1 else 0) := by
  obtain ⟨_, input, _, _, _, decoded, reordered, _, _⟩ := packet_checked accepted
  have eq := Except.ok.inj (decoded.symm.trans m.decoded)
  subst input
  obtain ⟨r, placed, found, named⟩ := DraftSelection.reorder_at reordered row
  obtain ⟨action, selected, marks, atRow, paired, bit⟩ := p.atPreparation resolved row active seed
  simp [ChoiceWire.Input.choices, placed, named] at atRow
  exact ⟨action, r, marks, found, paired, by simpa only [atRow] using bit⟩

end SafeVote.Format2.DraftPresentation
