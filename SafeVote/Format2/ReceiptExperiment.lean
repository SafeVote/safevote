import SafeVote.Format2.ReviewedOracle

/-! From the voter's saved review to the exact signed group total in the
    finite hash experiment. Keep the query support independent of its digest. -/
namespace SafeVote.Format2.ChallengeCount
open Profile Cbor ContestProof DraftPresentation DraftBallot

private def attachments (body : LockedLog.Earlier) := body.header :: body.credential :: body.parts

private theorem collision_in {support : Bytes → Prop} {as bs : List Bytes}
    (a : ∀ x ∈ as, support x) (b : ∀ y ∈ bs, support y) (col : Log.CollideIn as bs) :
    ∃ x y, support x ∧ support y ∧ Log.Collide x y := by
  obtain ⟨x,m,y,n,eq⟩ := col
  exact ⟨x,y,a x m,b y n,eq⟩

namespace Ordinary
variable {pin code : Digest}

def ReceiptTotal (f : TallyReport.View .test pin code) (s : Pending.Saved)
    (contest : Token) (part : Bytes) (j bit : Nat) : Prop :=
  ∃ ri gi out reported, ∃ e : Tally.GroupEvidence f.tally ri gi out reported,
    ∃ k : Nat, ∃ c : SumInput.Contribution, ∃ n : Nat,
      out.contest = contest ∧ (e.verified.grouped.inputs.filter
        (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
      c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧ c.part = part ∧
      reported.2[j]? = some n ∧
      CorrectTotal f.closed.admitted.result.keys.joint reported.1.ballots e.matrix k j n bit

def ReceiptInputs (f : TallyReport.View .test pin code) (s : Pending.Saved) (contest : Token)
    (j : Nat) (keyInput x : Bytes) : Prop :=
  (∃ ri gi out reported, ∃ e : Tally.GroupEvidence f.tally ri gi out reported,
    out.contest = contest ∧ Uses e j x) ∨
  x ∈ attachments s.ballot.body ∨
  (∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
    x ∈ attachments item) ∨
  x = keyInput ∨ x = ElectionContext.keysInput
    (ElectionContext.roll (ElectionContext.definition pin) (digest f.base.snapshot.rollHead))
    f.closed.admitted.result.digest f.closed.admitted.result.keys

variable {x y : AdmissionWire.Input} {s : Pending.Saved} {f : TallyReport.View .test pin code}

def CorrectReview (f : TallyReport.View .test pin code) (s : Pending.Saved)
    (h : BallotHeader) (request : DraftSelection.Request) (shape : ContestShape) (id : Token)
    (i j : Nat) : Prop :=
  ∃ r : ChoiceWire.Contest, ∃ part,
    request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
    s.ballot.body.parts[i]? = some part ∧ h.parts.val[i]? = some (shape.id, digest part) ∧
    ReceiptTotal f s shape.id part j (if id ∈ r.selected.val then 1 else 0)

/-- A counted ordinary receipt has its reviewed option's exact group sum
    or a challenge/attachment/key event in the listed support. -/
theorem receipt_explained {handle : Digest}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}
    {request : DraftSelection.Request} {raw : Bytes} {seed : Nonce.Seed}
    (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    {d : Reviewed a.snapshot Audit.work}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes}
    (taken : DraftSession.TookReview (a := a) token w d)
    {submission admission final : Bytes}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (saved : SubmissionWire.read submission = .ok s.ballot)
    (checked : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : Dispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, .counted, none⟩)
    (tally : TallyReport.read .test pin code final = .ok f) :
    Explained f.closed.admitted.result.keys.joint (CorrectReview f s checked.header request shape id i p.index)
      (ReceiptInputs f s shape.id p.index a.request.history.keyInput) := by
    obtain ⟨r,part,choice,attached,ref,mark | key⟩ :=
      p.reviewed_total_pinned accepted resolved row active made taken routed saved checked
        position root hit read compared tally
    · rcases ordinary_mark_total mark.2 with
        ⟨ri,gi,out,reported,e,k,c,n,name,slot,pos,tracker,same,claimed,good | trouble⟩ | attach
      · exact .inl ⟨r,part,choice,attached,ref,ri,gi,out,reported,e,k,c,n,name,slot,pos,tracker,same,claimed,good⟩
      · obtain ⟨input,used,forced⟩ := trouble
        exact .inr (.inl ⟨input, Or.inl ⟨ri,gi,out,reported,e,name,used⟩, forced⟩)
      · obtain ⟨item,found,col⟩ := attach
        exact .inr (.inr (collision_in (fun _ mem => Or.inr (.inl mem))
          (fun _ mem => Or.inr (.inr (.inl ⟨item,found,mem⟩))) col))
    · exact .inr (.inr ⟨_,_, Or.inr (.inr (.inr (.inl rfl))), Or.inr (.inr (.inr (.inr rfl))), key.2⟩)
end Ordinary

namespace Amended
variable {pin code : Digest}

def ReceiptTotal (f : AmendedTally.View .test pin code) (ri : Nat) (out : Tally.Result)
    (s : Pending.Saved) (part : Bytes) (j : Nat) (id : Token) (bit : Nat) : Prop :=
  ∃ gi reported, ∃ e : AmendedTally.GroupEvidence f.tally ri gi out reported,
    ∃ k : Nat, ∃ c : SumInput.Contribution, ∃ n : Nat,
      (e.verified.grouped.collected.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
      c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧ c.part = part ∧
      e.verified.grouped.contest.canonical[j]? = some id ∧ reported.2[j]? = some n ∧
      CorrectTotal f.closed.audit.timeline.ceremony.keys.joint reported.1.ballots e.matrix k j n bit

/-- The history, epoch, attachment, and election key comparisons each name
    the actual pair of inputs involved in authenticating the surviving ID. -/
inductive ReceiptInputs (f : AmendedTally.View .test pin code) (ri : Nat) (out : Tally.Result)
    (s : Pending.Saved) (j epoch : Nat) (left right : List Bytes) (draftEpoch draftKey : Bytes) :
    Bytes → Prop where
  | challenge {gi reported} (e : AmendedTally.GroupEvidence f.tally ri gi out reported) {x} :
      Uses e j x → ReceiptInputs f ri out s j epoch left right draftEpoch draftKey x
  | saved {x} : x ∈ attachments s.ballot.body → ReceiptInputs f ri out s j epoch left right draftEpoch draftKey x
  | attached {item x} : f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item →
      x ∈ attachments item → ReceiptInputs f ri out s j epoch left right draftEpoch draftKey x
  | earlierTree {x} : x ∈ Log.mthInputs left → ReceiptInputs f ri out s j epoch left right draftEpoch draftKey x
  | reviewedTree {x} : x ∈ Log.mthInputs right → ReceiptInputs f ri out s j epoch left right draftEpoch draftKey x
  | originalVersion : ReceiptInputs f ri out s j epoch left right draftEpoch draftKey draftEpoch
  | recordedVersion {v} : f.closed.audit.timeline.epochAt? epoch = some v →
      ReceiptInputs f ri out s j epoch left right draftEpoch draftKey v.raw
  | reviewedKey : ReceiptInputs f ri out s j epoch left right draftEpoch draftKey draftKey
  | recordedKey : ReceiptInputs f ri out s j epoch left right draftEpoch draftKey (ElectionContext.keysInput
      (ElectionContext.roll (ElectionContext.definition f.closed.audit.timeline.start.pin)
        (digest f.base.admission.rules.head))
      f.closed.audit.timeline.ceremony.digest f.closed.audit.timeline.ceremony.keys)

variable {x y : AdmissionWire.Input} {s : Pending.Saved} {f : AmendedTally.View .test pin code}

def CorrectReview (f : AmendedTally.View .test pin code) (s : Pending.Saved)
    (h : BallotHeader) (request : DraftSelection.Request) (shape : ContestShape) (id : Token)
    (i j ri : Nat) (out : Tally.Result) : Prop :=
  ∃ r : ChoiceWire.Contest, ∃ part,
    request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
    s.ballot.body.parts[i]? = some part ∧ h.parts.val[i]? = some (shape.id, digest part) ∧
    ∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
      style.ballot.id = h.styleId ∧
      let survives := out.contest ∈ style.ballot.contests.map ContestShape.id ∧
        out.contest ∉ DefinitionSelection.voided h.state.toNat f.closed.audit.timeline.view.changes
      (f.HasRow ri out s.position ↔ survives) ∧
      (survives → ReceiptTotal f ri out s part j id (if id ∈ r.selected.val then 1 else 0))

/-- A voided contest has no row. A surviving contest has the exact integer
    total for the reviewed option ID at its canonical signed column, except
    for a forced challenge or a collision among the named inputs. -/
theorem receipt_explained {handle : Digest}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {i : Nat} {shape : ContestShape} {c : Definition.Contest} {id : Token}
    {request : DraftSelection.Request} {raw : Bytes} {seed : Nonce.Seed}
    (p : Position c id) (accepted : DraftSelection.packet a request = .ok raw)
    {m : DraftChoices.Mapped a raw} (resolved : DraftChoices.resolve a raw = .ok m)
    (row : a.style.ballot.contests[i]? = some shape)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    {d : Reviewed a.snapshot Audit.work}
    (made : AuthenticatedDraft.prepare a seed m.marks = .ok d)
    {token : DraftSession.Token} {w : Void IO.RealWorld}
    {definition election evidence signature : Bytes}
    (taken : DraftSession.TookReview (a := a) token w d)
    {submission admission final : Bytes}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (saved : SubmissionWire.read submission = .ok s.ballot)
    (checked : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : AmendedDispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    (tally : AmendedTally.read .test pin code final = .ok f)
    {ri : Nat} {out : Tally.Result} (returned : f.tally.results[ri]? = some out)
    (named : out.contest = shape.id) :
    Explained f.closed.audit.timeline.ceremony.keys.joint
      (CorrectReview f s checked.header request shape id i p.index ri out)
      (ReceiptInputs f ri out s p.index checked.header.state.toNat
    (y.rules.entries.take s.position) x.rules.entries v.timeline.view.current.raw a.request.history.keyInput) := by
    obtain ⟨r,part,choice,attached,ref,⟨item,found,eq | col⟩ | tree | ⟨_,atEpoch,epochCol⟩ | keyCol⟩ :=
      p.reviewed_amended_option accepted resolved row active made taken routed saved checked
        position root hit read compared tally returned named
    · obtain ⟨_,style,listed,styleId,hasRow,selected⟩ := eq
      by_cases survives : out.contest ∈ style.ballot.contests.map ContestShape.id ∧
          out.contest ∉ DefinitionSelection.voided checked.header.state.toNat f.closed.audit.timeline.view.changes
      · obtain ⟨gi,reported,e,k,c,n,slot,pos,tracker,same,idEq,claimed,good | trouble⟩ :=
          amended_named_total (selected survives)
        · exact .inl ⟨r,part,choice,attached,ref,style,listed,styleId,hasRow,
            fun _ => ⟨gi,reported,e,k,c,n,slot,pos,tracker,same,idEq,claimed,good⟩⟩
        · obtain ⟨input,used,forced⟩ := trouble
          exact .inr (.inl ⟨input,.challenge e used,forced⟩)
      · exact .inl ⟨r,part,choice,attached,ref,style,listed,styleId,hasRow,fun h => (survives h).elim⟩
    · exact .inr (.inr (collision_in (fun _ m => ReceiptInputs.saved m)
        (fun _ m => ReceiptInputs.attached found m) col))
    · exact .inr (.inr (collision_in (fun _ m => ReceiptInputs.earlierTree m)
        (fun _ m => ReceiptInputs.reviewedTree m) tree))
    · exact .inr (.inr ⟨_,_,.originalVersion,.recordedVersion atEpoch,epochCol⟩)
    · exact .inr (.inr ⟨_,_,.reviewedKey,.recordedKey,keyCol⟩)
end Amended
end SafeVote.Format2.ChallengeCount
