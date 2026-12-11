import SafeVote.Format2.AmendedOption

/-! # Identify the definition at the saved slot of an amended count

The public amendment entries carry the digest of each successor definition.
Compare those public fields in log order, including the original pin at
state zero. No uniqueness of signatures or hash preimages is assumed. -/
namespace SafeVote.Format2.AmendedDispute
open Profile Cbor DefinitionTimeline

private noncomputable def published (raw : Bytes) : Option (Option Value) :=
  match LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw with
  | .error _ => none
  | .ok e => if e.rowType.val = "definition-amend" then some e.publicFields[1]? else none

private theorem published_length (entries : List Bytes) :
    (entries.filterMap published).length = (amendmentIds entries).length := by
  induction entries with
  | nil => rfl
  | cons raw rows ih =>
    unfold amendmentIds at ih ⊢
    cases h : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw with
    | error => simpa only [List.filterMap_cons, published, h] using ih
    | ok e =>
      by_cases kind : e.rowType.val = "definition-amend" <;>
        simp only [List.filterMap_cons, published, h, kind, ite_true, ite_false, List.length_cons, ih]

private noncomputable def field (e : Epoch .test) : Option Value := some (.bytes e.pin.val)

private theorem trace_pins {a code first} {start last : Epoch .test}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes last out report headers successors) :
    successors.map field = entries.filterMap published ∧
      (start :: successors)[successors.length]? = some last := by
  induction t with
  | done => exact ⟨rfl, rfl⟩
  | amend decoded kind step _ ih =>
    have fields := (DefinitionAmendment.bind_ok step.signed.bound).2.2.2.2.2.2.1
    refine ⟨?_, ih.2⟩
    rw [List.map_cons, ih.1]
    simp [published, field, decoded, kind, fields, DefinitionAmendment.publicFields, step.pinned]
  | header decoded kind _ _ _ _ ih | skip decoded kind _ _ ih =>
    exact ⟨by simp [published, decoded, kind, ih.1], ih.2⟩

variable {pin code : Digest} {x y : AdmissionWire.Input}
  {s : Pending.Saved} {f : AmendedTally.View .test pin code}

/-- The scan starts after the lock. Its authenticated amendment count
    agrees with whole-log admission, so the skipped rows contribute none. -/
private theorem pins {closed : Bool} (v : AdmissionReport.Checked .test pin code x closed) :
    (v.timeline.start :: v.timeline.view.successors).map field =
        some (.bytes pin.val) :: x.rules.entries.filterMap published ∧
    v.timeline.epochAt? (amendmentIds x.rules.entries).length = some v.timeline.view.current := by
  have scan := scan_trace (replay_facts v.replayed).2.2.2
  obtain ⟨next, last⟩ := trace_pins scan
  have length : (amendmentIds x.rules.entries).length =
      (amendmentIds (x.rules.entries.drop v.timeline.ceremony.entries.length).tail).length := by
    rw [← show v.timeline.view.ids = amendmentIds x.rules.entries from v.trace.consumed.2.2.2.2,
      scan.projection.1, List.nil_append]
  have whole := (List.Sublist.filterMap published
    ((List.tail_sublist _).trans (List.drop_sublist v.timeline.ceremony.entries.length x.rules.entries)))
    |>.eq_of_length (by rw [published_length, published_length, length])
  rw [whole] at next
  have n := congrArg List.length next
  rw [List.length_map, published_length] at n
  rw [← n, List.map_cons, next]
  exact ⟨by rw [field, (verifyRows_pins v.replayed).pin], last⟩

private theorem epoch_pin (v : AdmissionReport.Checked .test pin code x)
    (w : AdmissionReport.Checked .test pin code y true) (k : Nat)
    (shared : y.rules.entries.take k = x.rules.entries) :
    ∃ epoch, w.timeline.epochAt? (amendmentIds x.rules.entries).length = some epoch ∧
      v.timeline.view.current.pin = epoch.pin := by
  have old := (pins v).1
  have larger := (pins w).1
  rw [← List.take_append_drop k y.rules.entries, shared, List.filterMap_append,
    ← List.cons_append, ← old] at larger
  have final := (pins v).2
  unfold Result.epochAt? at final
  obtain ⟨bound, _⟩ := List.getElem?_eq_some_iff.mp final
  have slot := congrArg (fun xs => xs[(amendmentIds x.rules.entries).length]?) larger
  rw [List.getElem?_append_left (by rwa [List.length_map]), List.getElem?_map,
    List.getElem?_map, final, Option.map_some] at slot
  obtain ⟨epoch, found, same⟩ := Option.map_eq_some_iff.mp slot
  exact ⟨epoch, found, Subtype.ext (Value.bytes.inj (Option.some.inj same.symm))⟩

/-- Either the definition used in the review is exactly the one authenticated
    at the ballot's signed state in SVX1, or two distinct hash inputs agree.
    The first alternative needs neither an independent epoch nor its pin. -/
theorem reviewed_epoch {admission final : Bytes}
    (v : AdmissionReport.Checked .test pin code x)
    (r : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (ok : verify pin code s.position s.tracker r.header.revision admission final =
      .ok ⟨.consistent, .selected, none⟩)
    (tally : AmendedTally.read .test pin code final = .ok f) :
    (∃ epoch, f.closed.audit.timeline.epochAt? r.header.state.toNat = some epoch ∧
      (v.timeline.view.current.raw = epoch.raw ∨ Log.Collide v.timeline.view.current.raw epoch.raw)) ∨
    Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position)) (Log.mthInputs x.rules.entries) := by
  rcases (r.reviewed_append v position root hit).2 with ⟨before, _⟩ | collision
  · obtain ⟨valid, _⟩ := List.getElem?_eq_some_iff.mp (r.classification.2.1.mp hit).1
    obtain ⟨_, checked, _, _, shared, inside, _⟩ := consistent_selected read valid ok
    cases Except.ok.inj (checked.symm.trans tally)
    have prefixRows := congrArg (List.take s.position) shared
    rw [List.take_take, Nat.min_eq_left (Nat.le_of_lt valid), List.take_take,
      Nat.min_eq_left (Nat.le_of_lt inside), before] at prefixRows
    obtain ⟨epoch, found, pinEq⟩ := epoch_pin v f.closed.audit s.position prefixRows
    obtain ⟨_, _, _, _, _, ⟨update⟩⟩ := r.authorized
    have state := update.checked.2.1
    rw [before] at state
    rw [state]
    refine .inl ⟨epoch, found, ?_⟩
    by_cases eq : v.timeline.view.current.raw = epoch.raw
    · exact .inl eq
    · exact .inr ⟨eq, v.timeline.view.current.checked.pinned.trans
        ((congrArg Subtype.val pinEq).trans epoch.checked.pinned.symm)⟩
  · exact .inr collision

end SafeVote.Format2.AmendedDispute

namespace SafeVote.Format2
open Profile Cbor ContestProof SumInput

namespace DraftPresentation
open DraftBallot
variable {pin code : Digest} {x y : AdmissionWire.Input} {s : Pending.Saved}
  {f : AmendedTally.View .test pin code}

/-- From the saved review and consistent selected admission, identify the
    option in the actual signed group. A ballot contributes exactly when its
    contest survives. No separate epoch, layout or group match is assumed.
    The numerical result in NamedColumn still requires honest shares,
    openings of the other rows and the sum bound. -/
theorem Position.reviewed_amended_option {handle : Digest}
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
    ∃ r : ChoiceWire.Contest, ∃ part,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      s.ballot.body.parts[i]? = some part ∧
      checked.header.parts.val[i]? = some (shape.id, digest part) ∧
      ((∃ item, f.base.admission.ballots[Pending.bodyIndex f.base.admission s.position]? = some item ∧
        ((item = s.ballot.body ∧
          ∃ style ∈ f.closed.audit.timeline.view.current.checked.election.styles,
            style.ballot.id = checked.header.styleId ∧
            let survives := out.contest ∈ style.ballot.contests.map ContestShape.id ∧
              out.contest ∉ DefinitionSelection.voided checked.header.state.toNat
                f.closed.audit.timeline.view.changes
            (f.HasRow ri out s.position ↔ survives) ∧
            (survives → f.NamedColumn ri out s part p.index id
              (if id ∈ r.selected.val then 1 else 0))) ∨
          Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
            (item.header :: item.credential :: item.parts))) ∨
        Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position)) (Log.mthInputs x.rules.entries) ∨
        (∃ epoch, f.closed.audit.timeline.epochAt? checked.header.state.toNat = some epoch ∧
          Log.Collide v.timeline.view.current.raw epoch.raw) ∨
        Log.Collide a.request.history.keyInput
          (ElectionContext.keysInput
            (ElectionContext.roll (ElectionContext.definition f.closed.audit.timeline.start.pin)
              (digest f.base.admission.rules.head))
            f.closed.audit.timeline.ceremony.digest f.closed.audit.timeline.ceremony.keys)) := by
  obtain ⟨_, r, part, choice, attached, reference, outcome⟩ :=
    p.reviewed_amended_total accepted resolved row active made taken routed saved checked
      position root hit read compared tally returned named
  refine ⟨r, part, choice, attached, reference, ?_⟩
  rcases outcome with ⟨_, item, found, same⟩ | ⟨_, collision⟩
  · rcases AmendedDispute.reviewed_epoch v checked position root hit read compared tally with
      ⟨epoch, atState, sameEpoch⟩ | collision
    · rcases sameEpoch with reviewed | collision
      · refine .inl ⟨item, found, same.imp_left ?_⟩
        rintro ⟨body, style, listed, name, present, marks⟩
        refine ⟨body, style, listed, name, present, fun survives => ?_⟩
        exact AmendedTally.View.reported_option p active checked atState reviewed named
          survives.2 (marks survives)
      · exact .inr (.inr (.inl ⟨epoch, atState, collision⟩))
    · exact .inr (.inl collision)
  · exact .inr (.inr (.inr collision))

end DraftPresentation
end SafeVote.Format2
