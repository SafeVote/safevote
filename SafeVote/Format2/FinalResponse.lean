import SafeVote.Format2.ReviewContinuity
import SafeVote.Format2.PartSource

/-! # From an exact saved ballot to its verified final disposition

The comparison must accept the entire saved admission as a prefix of
ordinary SVT1 voting. Ineligible ballots need not have any successor.
No injectivity assumption is made about SHA-256. -/
namespace SafeVote.Format2
open Profile

private theorem parts_hashed {s : DraftBallot.Snapshot} {budget : ContestRandomness.Budget}
    {h : BallotHeader} {parts : List Bytes}
    (checked : DraftBallot.checkParts s budget h parts = .ok ()) :
    parts.map sha = h.parts.val.map (fun ref => ref.2.val) := by
  have ok := checked
  unfold DraftBallot.checkParts at ok
  iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨u, style, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, length, _⟩ := Profile.Checked.bind_ok.mp ok
  have size : parts.length = s.style.contests.length := eq_of_beq (Profile.Checked.require_ok.mp length)
  have refs := congrArg List.length (BallotPart.checkStyle_ok style).2.1
  simp only [List.length_map] at refs
  apply List.ext_getElem
  · simp only [List.length_map, size, refs]
  intro i hi _
  rw [List.length_map] at hi
  have atShape := List.getElem?_eq_getElem (show i < s.style.contests.length by omega)
  obtain ⟨digest, ref, hash, _⟩ := DraftBallot.checkParts_at checked atShape (List.getElem?_eq_getElem hi)
  simp only [List.getElem_map]
  obtain ⟨_, atRef⟩ := List.getElem?_eq_some_iff.mp ref
  rw [hash, atRef]

private theorem same_or_collision {xs ys : List Bytes} (same : xs.map sha = ys.map sha) :
    xs = ys ∨ Log.CollideIn xs ys := by
  induction xs generalizing ys with
  | nil => simp_all
  | cons x xs ih =>
    cases ys with
    | nil => simp at same
    | cons y ys =>
      obtain ⟨hashed, rest⟩ := List.cons.inj same
      by_cases head : x = y
      · rcases ih rest with eq | collision
        · exact .inl (by rw [head, eq])
        · exact .inr (collision.mono (fun _ h => .tail _ h) (fun _ h => .tail _ h))
      · exact .inr ⟨x, .head _, y, .head _, head, hashed⟩

variable {pin code : Digest} {x y : AdmissionWire.Input} {s : Pending.Saved}

/-- Equal canonical log entry bytes fix every attached byte unless a
    header, credential or encrypted part supplies an actual collision. -/
theorem SignedBallot.Checked.same_attachments
    {a b : DraftBallot.Snapshot} {pa pb : SignedBallot.Policy}
    {e : LogEntry} {left right : LockedLog.Earlier}
    (l : SignedBallot.Checked a pa Audit.work ⟨left.credential, e, left.header, left.parts⟩)
    (r : SignedBallot.Checked b pb Audit.work ⟨right.credential, e, right.header, right.parts⟩) :
    (left = right ∧ l.header = r.header) ∨
      Log.CollideIn (left.header :: left.credential :: left.parts)
        (right.header :: right.credential :: right.parts) := by
  obtain ⟨_, _, _, cap, enc, dig, _⟩ := BallotHeader.bind_ok l.bound
  obtain ⟨_, _, _, _, enc', dig', _⟩ := BallotHeader.bind_ok r.bound
  by_cases eq : left.header = right.header
  · have same : l.header = r.header := BallotHeader.codec.encode_injective
      (by rw [← enc]; exact Nat.lt_of_le_of_lt cap (by decide)) (enc.symm.trans (eq.trans enc'))
    have keys : sha left.credential = sha right.credential :=
      l.pinnedDigest.trans ((congrArg (fun h : BallotHeader => h.credentialId.val) same).trans r.pinnedDigest.symm)
    have parts : left.parts.map sha = right.parts.map sha :=
      (parts_hashed l.verified).trans ((congrArg (fun h : BallotHeader =>
        h.parts.val.map (fun ref => ref.2.val)) same).trans (parts_hashed r.verified).symm)
    rcases same_or_collision (xs := left.credential :: left.parts)
        (ys := right.credential :: right.parts) (by simp only [List.map_cons, keys, parts]) with rest | hc
    · obtain ⟨cred, ps⟩ := List.cons.inj rest
      exact .inl ⟨by cases left; cases right; simp_all only, same⟩
    · exact .inr (hc.mono (fun _ h => .tail _ h) (fun _ h => .tail _ h))
  · exact .inr ⟨_, .head _, _, .head _, eq, dig.symm.trans dig'⟩

namespace Dispute

-- Proof-local names for the private branches of the executable verifier.
-- The applications below check definitional equality with those branches.
private noncomputable abbrev receiptFor (v : AdmissionReport.Checked .test pin code y)
    (position : Nat) (tracker : Digest) (revision : UInt64) : Check AmendedScan.Receipt := do
  let [receipt] := v.receipts.filter (fun r => r.position == position) | throw "row.missing"
  require (receipt.tracker == tracker && receipt.header.revision == revision) "row.missing"
  return receipt

private theorem at_receipt {v : AdmissionReport.Checked .test pin code y}
    {position : Nat} {tracker : Digest} {revision : UInt64} {r : AmendedScan.Receipt}
    (ok : receiptFor v position tracker revision = .ok r) :
    r.position = position ∧ r.tracker = tracker ∧ r.header.revision = revision := by
  unfold receiptFor at ok
  split at ok
  · rename_i found eq
    obtain ⟨_, check, out⟩ := Profile.Checked.bind_ok.mp ok
    rw [← Profile.Checked.pure_ok.mp out]
    have mem : found ∈ v.receipts.filter (fun a => a.position == position) := by rw [eq]; simp
    have same := Profile.Checked.require_ok.mp check
    simp only [Bool.and_eq_true, beq_iff_eq] at same
    exact ⟨eq_of_beq (List.mem_filter.mp mem).2, same⟩
  · contradiction

private noncomputable abbrev lookup (f : TallyReport.View .test pin code)
    (position : Nat) (tracker : Digest) (revision : UInt64) : Check Ballot := do
  let some r := (Disposition.ballots f.closed).find? (fun r => r.position == position)
    | throw "row.missing"
  require (r.tracker == tracker.val && r.revision == revision) "row.missing"
  return if r.counted then .counted else .excluded

private theorem found {f : TallyReport.View .test pin code}
    {p : Nat} {tracker : Digest} {revision : UInt64} {b : Ballot}
    (ok : lookup f p tracker revision = .ok b) :
    ∃ row ∈ Disposition.ballots f.closed,
      row.position = p ∧ row.tracker = tracker.val ∧ row.revision = revision ∧
      b = if row.counted then .counted else .excluded := by
  unfold lookup at ok
  split at ok
  · rename_i row eq
    obtain ⟨_, check, out⟩ := Profile.Checked.bind_ok.mp ok
    have same := Profile.Checked.require_ok.mp check
    simp only [Bool.and_eq_true, beq_iff_eq] at same
    exact ⟨row, List.mem_of_find?_eq_some eq, eq_of_beq (List.find?_some
      (p := fun a : Disposition.Row => a.position == p) eq), same.1, same.2,
      (Profile.Checked.pure_ok.mp out).symm⟩
  · contradiction

private noncomputable abbrev compareOne (original : List Bytes) (receipt : AmendedScan.Receipt)
    (view : TallyReport.View .test pin code) : Check Finding := do
  let n := view.closed.voting.body.size.toNat
  let voting := (view.base.snapshot.rows.take n).map RollPrefix.Row.raw
  let (history, first) := compareHistory original voting
  let position := receipt.position
  let ballot ← if position ≥ n then pure Ballot.outsideClose else do
    if slotConflict original voting position (history, first) then pure Ballot.slotConflict
    else lookup view position receipt.tracker receipt.header.revision
  return ⟨history, ballot, first⟩

private theorem consistent {f : TallyReport.View .test pin code} {original : List Bytes}
    {r : AmendedScan.Receipt} {b : Ballot} (valid : r.position < original.length)
    (ok : compareOne original r f = .ok ⟨.consistent, b, none⟩) :
    let n := f.closed.voting.body.size.toNat
    let voting := (f.base.snapshot.rows.take n).map RollPrefix.Row.raw
    voting.take original.length = original ∧ r.position < n ∧
    lookup f r.position r.tracker r.header.revision = .ok b := by
  let n := f.closed.voting.body.size.toNat
  let voting := (f.base.snapshot.rows.take n).map RollPrefix.Row.raw
  have shared (eq : compareHistory original voting = (.consistent, none)) :
      voting.take original.length = original ∧ r.position < n := by
    have proof := compareHistory_classified original voting
    rw [eq] at proof
    cases proof with
    | consistent prefixRows =>
      have length := congrArg List.length prefixRows
      simp only [voting, List.length_take, List.length_map] at length
      exact ⟨prefixRows, by omega⟩
  unfold compareOne at ok
  dsimp only at ok
  generalize cmp : compareHistory original _ = result at ok
  obtain ⟨history, first⟩ := result
  dsimp only at ok
  split at ok
  · rename_i ge
    obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨rfl, _, rfl⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
    exact False.elim (Nat.not_le_of_lt (shared cmp).2 ge)
  · split at ok
    · rename_i conflict
      obtain ⟨_, _, done⟩ := Profile.Checked.bind_ok.mp ok
      obtain ⟨rfl, _, rfl⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
      contradiction
    · obtain ⟨_, hit, done⟩ := Profile.Checked.bind_ok.mp ok
      obtain ⟨rfl, rfl, rfl⟩ := Finding.mk.inj (Profile.Checked.pure_ok.mp done)
      exact ⟨(shared cmp).1, (shared cmp).2, hit⟩

/-- A consistent single-source finding for a real saved slot identifies
    its actual public disposition row inside the signed voting boundary. -/
theorem consistent_row {admission final : Bytes} {b : Ballot}
    {position : Nat} {tracker : Digest} {revision : UInt64}
    (read : AdmissionWire.read admission = .ok y) (valid : position < y.rules.entries.length)
    (ok : verify pin code position tracker revision admission final = .ok ⟨.consistent, b, none⟩) :
    ∃ f : TallyReport.View .test pin code,
      TallyReport.read .test pin code final = .ok f ∧ y.rules.locked = f.raw ∧
      ((f.base.snapshot.rows.take f.closed.voting.body.size.toNat).map RollPrefix.Row.raw).take
        y.rules.entries.length = y.rules.entries ∧ position < f.closed.voting.body.size.toNat ∧
      ∃ row ∈ Disposition.ballots f.closed,
        row.position = position ∧ row.tracker = tracker.val ∧ row.revision = revision ∧
        b = if row.counted then .counted else .excluded := by
  unfold verify at ok
  obtain ⟨_, initial, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases Except.ok.inj (initial.symm.trans read)
  obtain ⟨admitted, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨f, tally, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, locked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨r, selected, compared⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pos, tag, rev⟩ := at_receipt (v := admitted) (position := position)
    (tracker := tracker) (revision := revision) (r := r) selected
  obtain ⟨shared, lt, hit⟩ := consistent (f := f) (r := r) (original := y.rules.entries)
    (b := b) (by rw [pos]; exact valid) compared
  rw [pos, tag, rev] at hit
  exact ⟨f, tally, eq_of_beq (Profile.Checked.require_ok.mp locked), shared, pos ▸ lt, found hit⟩

end Dispute

variable {f : TallyReport.View .test pin code} {b : Canvass.Ballot}

private theorem final_checked (r : Pending.Checked pin code y s)
    (member : b ∈ f.closed.record.ballots)
    (location : (f.base.snapshot.rows.map RollPrefix.Row.raw)[b.position]? = some s.ballot.entry) :
    b.handle ∈ Lifecycle.handles f.closed.admitted ∧ b.handle = r.header.handle.val ∧
    ∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows b.position]? = some item ∧
      (item = s.ballot.body ∨
        Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
          (item.header :: item.credential :: item.parts)) := by
  obtain ⟨i, atBallot⟩ := List.mem_iff_getElem?.mp member
  obtain ⟨row, entry, atRow, decoded, kind, subject, _, index⟩ := f.closed.ballot_at atBallot
  rw [List.getElem?_map, atRow, Option.map_some] at location
  have raw := Option.some.inj location
  have used : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok s.ballot.decoded := by
    rw [raw]; exact s.ballot.parsed
  cases Except.ok.inj (decoded.symm.trans used)
  obtain ⟨hi, _⟩ := List.getElem?_eq_some_iff.mp atBallot
  rw [f.closed.ballots_length] at hi
  have evidence : f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows b.position]? =
      some f.base.snapshot.ballots[i] := by rw [Audit.headerIndex, index, List.getElem?_eq_getElem hi]
  obtain ⟨h, old, next, reg, _, accepted⟩ :=
    f.closed.admitted.scan.steps.atHeader atRow decoded kind evidence
  have owner : h.handle.val = b.handle := by
    simpa [Audit.subject, (BallotHeader.bind_ok accepted.1).2.2.2.2.2.2.2,
      BallotHeader.publicFields] using subject
  rw [f.closed.admitted.scan.steps.registration_eq] at reg
  obtain ⟨a, initial, _⟩ := Option.map_eq_some_iff.mp reg
  obtain ⟨registration, listed, tag, _⟩ := (f.closed.admitted.scan.initialIndex.lookup _ _).mp initial
  refine ⟨List.mem_map.mpr ⟨registration, listed, tag.trans owner⟩, ?_, _, evidence, ?_⟩
  · simpa [Audit.subject, (BallotHeader.bind_ok r.bound).2.2.2.2.2.2.2,
      BallotHeader.publicFields] using subject.symm
  obtain ⟨signed⟩ := accepted.2.2.2.1
  obtain ⟨_, _, _, _, _, ⟨update⟩⟩ := r.authorized
  obtain ⟨original⟩ := update.checked.2.2.2.1
  exact (original.checked.same_attachments (left := s.ballot.body)
    (right := f.base.snapshot.ballots[i]) signed).imp_left (fun ok => ok.1.symm)

/-- Failure of an eligible ballot to count requires a *counted* later
    ballot for the same registration. A merely later submission cannot
    suffice and disqualification is a separate case. -/
theorem Disposition.eligible_successor
    (member : b ∈ f.closed.record.ballots) (registered : b.handle ∈ Lifecycle.handles f.closed.admitted)
    (eligible : f.closed.eligible b) (excluded : b ∉ f.closed.counted) :
    ∃ later ∈ f.closed.counted, later.handle = b.handle ∧ b.position < later.position := by
  let choices := (f.closed.record.ballots.filter f.closed.eligible).reverse
  have inside : b ∈ choices := List.mem_reverse.mpr (List.mem_filter.mpr ⟨member, eligible⟩)
  cases found : choices.find? (fun c => c.handle == b.handle) with
  | none =>
    have absent := List.find?_eq_none.mp found b inside
    simp at absent
  | some c =>
    have selected : c ∈ f.closed.counted :=
      List.mem_filterMap.mpr ⟨b.handle, registered, found⟩
    have same : c.handle = b.handle :=
      eq_of_beq (List.find?_some (p := fun c : Canvass.Ballot => c.handle == b.handle) found)
    have later := f.closed.counted_latest selected member eligible same.symm
    exact ⟨c, selected, same, later.resolve_left (fun eq => excluded (eq.symm ▸ selected))⟩

private theorem through_slot {rows : List RollPrefix.Row} {n : Nat}
    (shared : ((rows.take n).map RollPrefix.Row.raw).take y.rules.entries.length = y.rules.entries)
    (valid : s.position < y.rules.entries.length) (voting : s.position < n)
    (hit : y.rules.entries[s.position]? = some s.ballot.entry) :
    (rows.map RollPrefix.Row.raw)[s.position]? = some s.ballot.entry ∧
    Audit.headerIndex rows s.position = Pending.bodyIndex y s.position := by
  rw [List.map_take] at shared
  have row := congrArg (fun xs => xs[s.position]?) shared
  simp only [List.getElem?_take, valid, voting, ↓reduceIte, hit] at row
  have earlier := congrArg (List.take s.position) shared
  rw [List.take_take, Nat.min_eq_left (Nat.le_of_lt valid), List.take_take,
    Nat.min_eq_left (Nat.le_of_lt voting)] at earlier
  exact ⟨row, by rw [Audit.headerIndex, Pending.bodyIndex, List.map_take, earlier]⟩

/-- The public row, selection rule, contest inputs and byte-level
    continuity for this checked ballot at the reviewed boundary. -/
def Pending.Checked.FinalDisposition (r : Pending.Checked pin code y s)
    (review : AdmissionWire.Input) (final : Bytes) (verdict : Dispute.Ballot) : Prop :=
    ∃ f : TallyReport.View .test pin code,
      TallyReport.read .test pin code final = .ok f ∧ y.rules.locked = f.raw ∧
      (f.base.snapshot.rows.map RollPrefix.Row.raw)[s.position]? = some s.ballot.entry ∧
      s.position < f.closed.voting.body.size.toNat ∧
      ∃ row ∈ Disposition.ballots f.closed, ∃ b ∈ f.closed.record.ballots,
        row.position = s.position ∧ row.tracker = s.tracker.val ∧ row.revision = r.header.revision ∧
        b.position = s.position ∧ b.tracker = s.tracker.val ∧ b.handle = r.header.handle.val ∧
        verdict = (if row.counted then .counted else .excluded) ∧
        (verdict = .counted ↔ b ∈ f.closed.counted) ∧
        (verdict = .counted ↔ f.closed.eligible b ∧
          ∀ c ∈ f.closed.record.ballots, f.closed.eligible c → c.handle = b.handle →
            c.position ≤ b.position) ∧
        (verdict = .excluded → f.closed.eligible b →
          ∃ later ∈ f.closed.counted, later.handle = b.handle ∧ b.position < later.position) ∧
        (∀ out ∈ f.tally.results, ∃ inputs, SumInput.collect f.closed out.contest = .ok inputs ∧
          (b ∈ inputs.map SumInput.Contribution.ballot ↔
            verdict = .counted ∧ SumInput.participates f.closed out.contest b)) ∧
        ((y.rules.entries.take s.position = review.rules.entries ∧
          f.base.snapshot.ballots[review.ballots.length]? = some s.ballot.body) ∨
          Log.CollideIn (Log.mthInputs (y.rules.entries.take s.position))
            (Log.mthInputs review.rules.entries) ∨
          ∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
            Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
              (item.header :: item.credential :: item.parts))

/-- The actual consistent dispute verdict on an exact saved ballot links to
    selection and all the verified contest inputs. In the absence of one of
    the two exhibited collisions, the submitted attachments survive intact at
    the original ballot index. No claim is made that every contest belongs to
    that style, or that a selected ballot is a non-abstention. -/
theorem Pending.Checked.final_response {admission final : Bytes} {verdict : Dispute.Ballot}
    (r : Pending.Checked pin code y s)
    (v : AdmissionReport.Checked .test pin code x)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : Dispute.verify pin code s.position s.tracker r.header.revision admission final =
      .ok ⟨.consistent, verdict, none⟩) :
    r.FinalDisposition x final verdict := by
  have exactRow := (r.classification.2.1.mp hit).1
  have valid := (List.getElem?_eq_some_iff.mp exactRow).choose
  obtain ⟨f, tally, locked, shared, voting, row, listed, pos, tag, rev, decision⟩ :=
    Dispute.consistent_row read valid compared
  obtain ⟨b, member, placed, identified, _, selected⟩ := Disposition.source f.closed listed
  have slot := placed.symm.trans pos
  obtain ⟨location, index⟩ := through_slot (s := s) shared valid voting exactRow
  obtain ⟨registered, owner, item, attached, intact⟩ := final_checked (f := f) r member (by rw [slot]; exact location)
  have counted : verdict = .counted ↔ b ∈ f.closed.counted := by
    rw [decision, ← selected]
    cases row.counted <;> simp
  refine ⟨f, tally, locked, location, voting, row, listed, b, member, pos, tag, rev, slot,
    identified.symm.trans tag, owner, decision, counted, ?_, ?_, ?_, ?_⟩
  · rw [counted, f.closed.counted_iff_greatest, and_iff_right registered, and_iff_right member]
  · intro no eligible
    exact Disposition.eligible_successor (f := f) member registered eligible
      (fun yes => nomatch no.symm.trans (counted.mpr yes))
  · intro out returned
    obtain ⟨_, _, _, auth, rfl⟩ := f.tally.checked.authenticated returned
    refine ⟨_, auth.grouped.derived, ?_⟩
    rw [auth.grouped.ordered, List.mem_filter, counted]
    rfl
  · rw [slot] at attached
    rcases intact with same | collision
    · rcases (r.reviewed_append v position root hit).2 with kept | collision
      · have count := congrArg List.length v.trace.consumed.2.1
        simp only [List.length_map] at count
        rw [index, Pending.bodyIndex, kept.1, ← count, same] at attached
        exact Or.inl ⟨kept.1, attached⟩
      · exact Or.inr (Or.inl collision)
    · exact Or.inr (Or.inr ⟨item, attached, collision⟩)

namespace DraftPresentation
open Cbor DraftBallot ContestProof

/-- The very SVB1 returned for the displayed selection is the saved ballot,
    and the admission and final comparison use its real position, tracker
    and revision. FinalDisposition binds the complete ordered body, including
    this response, to the final log or exhibits the collision. -/
theorem Position.final_response {pin code handle : Digest} {x : AdmissionWire.Input}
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
    {submission admission final : Bytes} {verdict : Dispute.Ballot}
    (routed : DraftMemory.finishRoute (PrivateDraft.finish token definition election evidence signature w).val =
      some (.ok submission))
    (saved : SubmissionWire.read submission = .ok s.ballot)
    (checked : Pending.Checked pin code y s)
    (position : s.position = v.timeline.checkpoint.checkpoint.size)
    (root : s.root.val = v.timeline.checkpoint.checkpoint.root)
    (hit : Pending.classify y s = .exact)
    (read : AdmissionWire.read admission = .ok y)
    (compared : Dispute.verify pin code s.position s.tracker checked.header.revision admission final =
      .ok ⟨.consistent, verdict, none⟩) :
    ∃ out : DraftSession.Completed,
    let binding := BallotHeader.binding a.snapshot.binding.amendment out.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let j := p.index.toUInt64
    let nonce := Nonce.derive .int4096 ctx (.enc j)
    s.ballot.decoded = out.entry ∧ s.ballot.body = out.body ∧
    s.tracker = tracker d ∧ checked.header = out.header ∧
    checked.FinalDisposition x final verdict ∧
    out.body.header = BallotHeader.codec.encode out.header ∧ out.header.signature.val = signature ∧
    Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
      (BallotHeader.signingInput 1 code out.header) out.header.signature.val SignedBallot.context = true ∧
    ∃ r part columns proofs limits rows rs,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      out.body.parts[i]? = some part ∧ out.header.parts.val[i]? = some (shape.id, digest part) ∧
      verify shape Audit.work binding.digest a.snapshot.key (digest part) part = .ok () ∧
      BallotPart.bind shape (digest part) part =
        .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]) ∧
      let bit := if id ∈ r.selected.val then 1 else 0
      j.toNat = p.index ∧
      columns[p.index]? = some (ciphertext (int4096.lifted a.snapshot.key nonce.val bit)) ∧
      proofs.mapM readProof = .ok rows ∧ rows[p.index]? = some rs ∧
      ResponseBinding rs shape.bound bit nonce (Nonce.derive .int4096 ctx (.selU j)) (fun k =>
        (Nonce.derive .int4096 ctx (.selC j k), Nonce.derive .int4096 ctx (.selV j k))) := by
  obtain ⟨out, ok, entry, body⟩ := SubmissionWire.routed_input m made taken routed saved
  obtain ⟨_, response⟩ := p.submitted_response accepted resolved row active made taken ok
  have same : s.tracker = tracker d := by
    rw [← checked.identified, entry, (DraftSession.finish_bound taken ok).1]
  obtain ⟨_, _, _, limit, encoded, _⟩ := BallotHeader.bind_ok checked.bound
  have header : checked.header = out.header := BallotHeader.codec.encode_injective
    (by rw [← encoded]; exact Nat.lt_of_le_of_lt limit (by decide))
    (encoded.symm.trans ((congrArg LockedLog.Earlier.header body).trans response.1))
  exact ⟨out, entry, body, same, header,
    checked.final_response v position root hit read compared, response⟩

end DraftPresentation

end SafeVote.Format2
