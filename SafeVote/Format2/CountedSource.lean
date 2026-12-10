import SafeVote.Format2.AdmissionSource
import SafeVote.Format2.PartSource
import SafeVote.Format2.ScheduleSource
import SafeVote.Format2.GroupPartition
import SafeVote.Format2.TallySound

/-! # Each counted contest part comes from a signed ballot

Join the lifecycle schedule to the independent admission walk by log
position and by evidence index. No uniqueness of ciphertexts or absence
of hash collisions is assumed. -/
namespace SafeVote.Format2
open Profile Cbor

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {id : Token} {c : SumInput.Contribution}

namespace SumInput

private abbrev config (v : Lifecycle.Checked d code base) :=
  d.config (Audit.inputs base.snapshot code v.admitted.result) v.admitted.seed

/-- All three positions are distinct concepts. The log position addresses
    a canonical entry. The header index addresses its attached ballot.
    The slot selects the contest within that signed ballot. -/
def SignedAt (v : Lifecycle.Checked d code base) (id : Token) (c : Contribution) : Prop :=
  ∃ (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (old next : Audit.Account (config v) d.election.styles) (slot : Nat)
    (shape : ContestShape) (digest : Digest),
    (base.snapshot.rows.map RollPrefix.Row.raw)[c.ballot.position]? =
      some (LogEntry.codec.encode entry) ∧
    base.snapshot.ballots[Audit.headerIndex base.snapshot.rows c.ballot.position]? = some item ∧
    Audit.Ballot Audit.work entry item h old next ∧
    h.handle.val = c.ballot.handle ∧
    sha (BallotHeader.signingInput 1 code h) = c.ballot.tracker ∧
    c.cell = ⟨old.registration.leaf.unitId, old.registration.leaf.category⟩ ∧
    old.registration.style.ballot.contests[slot]? = some shape ∧ shape.id = id ∧
    item.parts[slot]? = some c.part ∧ h.parts.val[slot]? = some (id, digest) ∧
    sha c.part = digest.val ∧
    ContestProof.verify shape Audit.work (BallotHeader.binding code h).digest
      v.admitted.result.keys.joint digest c.part = .ok ()

theorem Source.signed (src : Source v id c) : SignedAt v id c := by
  obtain ⟨i, item, last, slot, _, atBallot, atItem, account, _, _, cell,
    _, slotId, atPart, _⟩ := src
  obtain ⟨row, entry, atRow, decoded, kind, subject, tracker, index⟩ := v.ballot_at atBallot
  have evidence : base.snapshot.ballots[Audit.headerIndex base.snapshot.rows c.ballot.position]? =
      some item := by rw [Audit.headerIndex, index]; exact atItem
  obtain ⟨h, old, next, registration, _, admitted⟩ :=
    v.admitted.scan.steps.atHeader atRow decoded kind evidence
  have bound := BallotHeader.bind_ok admitted.1
  have handle : h.handle.val = c.ballot.handle := by
    simpa [Audit.subject, bound.2.2.2.2.2.2.2, BallotHeader.publicFields] using subject
  rw [handle, account, Option.map_some] at registration
  have same := Option.some.inj registration
  rw [same] at cell slotId
  rw [List.getElem?_map] at slotId
  obtain ⟨shape, atShape, named⟩ := Option.map_eq_some_iff.mp slotId
  obtain ⟨signed⟩ := admitted.2.2.2.1
  have equal : signed.header = h := Except.ok.inj (signed.bound.symm.trans admitted.1)
  have verified := signed.verified
  rw [equal] at verified
  obtain ⟨digest, atDigest, hash, checked⟩ := DraftBallot.checkParts_at verified atShape atPart
  refine ⟨entry, item, h, old, next, slot, shape, digest, ?_, evidence, admitted, handle,
    ?_, cell, atShape, named, atPart, ?_, hash, ?_⟩
  · rw [List.getElem?_map, atRow, Option.map_some, (LogEntry.decode_ok decoded).1]
  · rw [← v.admitted.pins.2.2]
    exact bound.2.2.2.2.2.2.1.symm.trans tracker
  · rw [← named]; exact atDigest
  · conv => lhs; arg 3; rw [← v.admitted.pins.2.2]
    exact checked

end SumInput

/-- Every contribution used by a reported group has a checked source
    at the same position in the final witnessed log as at canvass. -/
theorem Tally.GroupEvidence.signed_input {x : TallyLog.Input} {t : Tally.Checked v x}
    {ri gi : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}
    (e : Tally.GroupEvidence t ri gi out reported)
    (inside : c ∈ e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell)) :
    SumInput.SignedAt v out.contest c ∧
    (x.entries base)[c.ballot.position]? =
      (base.snapshot.rows.map RollPrefix.Row.raw)[c.ballot.position]? ∧
    c.ballot ∈ v.counted := by
  have mem := (List.mem_filter.mp inside).1
  have src := e.verified.grouped.source mem
  obtain ⟨i, _, _, _, _, atBallot, _⟩ := src
  obtain ⟨_, _, atRow, _⟩ := v.ballot_at atBallot
  refine ⟨?_, ?_, ?_⟩
  · rw [congrArg Tally.Result.contest e.result_eq]
    exact (e.verified.grouped.source mem).signed
  · rw [TallyLog.Input.entries, List.getElem?_append_left]
    simpa using (List.getElem?_eq_some_iff.mp atRow).1
  · have selected := List.mem_map_of_mem (f := SumInput.Contribution.ballot) mem
    rw [e.verified.grouped.ordered] at selected
    exact (List.mem_filter.mp selected).1

end SafeVote.Format2
