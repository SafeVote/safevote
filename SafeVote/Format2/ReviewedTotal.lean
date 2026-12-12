import SafeVote.Format2.FinalResponse
import SafeVote.Format2.MatrixSource

/-! # A reviewed option in a published group total

Identify the contributor by the counted ballot even when ciphertexts repeat.
The private construction supplies the reviewed bit and its nonce in the
proof. Neither is disclosed in the signed output. -/
namespace SafeVote.Format2
open Profile Cbor ContestProof SumInput

private theorem read_at {xs : List Value} {ys : List Cipher} {j : Nat} {x : Value}
    (ok : xs.mapM readColumn = .ok ys) (atX : xs[j]? = some x) :
    ∃ ct, ys[j]? = some ct ∧ readColumn x = .ok ct := by
  induction xs generalizing ys j with
  | nil => simp at atX
  | cons head tail ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨ct, first, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨cs, more, done⟩ := Profile.Checked.bind_ok.mp rest
    cases done
    cases j with
    | zero => cases Option.some.inj atX; exact ⟨ct, rfl, first⟩
    | succ j => exact ih (ys := cs) (j := j) more atX

theorem read_mark {shape actual : ContestShape} {part : Bytes}
    {columns proofs limits : List Value} {row : List Cipher} {j key nonce bit : Nat}
    (bound : BallotPart.bind shape (digest part) part =
      .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]))
    (marked : columns[j]? = some (ciphertext (int4096.lifted key nonce bit)))
    (hk : member key = true) (read : SumAggregate.read actual part = .ok row) :
    row[j]? = some (int4096.lifted key nonce bit) := by
  unfold BallotPart.bind at bound
  split at bound
  · cases bound
  split at bound
  · cases bound
  split at bound
  · cases bound
  split at bound
  · cases bound
  rename_i decoded
  split at bound
  · cases bound
  cases bound
  obtain ⟨_, _, _, _, _, same, _, mapped⟩ := SumAggregate.read_inspected read decoded
  simp only [Value.array.injEq, List.cons.injEq, and_true] at same
  obtain ⟨_, rfl, rfl, rfl, rfl⟩ := same
  obtain ⟨ct, atCt, parsed⟩ := read_at (ys := row) mapped marked
  have group := int4096_laws.lifted_inGroup hk nonce bit
  have point_ok {x : Nat} (h : member x = true) : num (fixed 512 x) = x :=
    num_fixed (Nat.lt_trans (member_iff.mp h).2.1 p_fits)
  simp only [ciphertext, pair, readColumn, point, point_ok group.1, point_ok group.2] at parsed
  iterate 3 obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
  cases parsed
  exact atCt

namespace Tally
variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {x : TallyLog.Input} {t : Checked v x}
  {ri gi : Nat} {out : Result} {reported : SumGroups.Group × List Nat}

/-- Only the surrounding rows need externally supplied openings. -/
def MarkedColumn (key threshold ballots : Nat) (matrix : List (List Cipher))
    (shares : List SumShares.Share) (i j n bit : Nat) : Prop :=
    ∀ (before after : List (Nat × Nat)) (rest : List Nat),
    (matrix.take i).filterMap (·[j]?) =
      (before.map fun x => int4096.lifted key x.1 x.2) →
    (matrix.drop (i + 1)).filterMap (·[j]?) =
      (after.map fun x => int4096.lifted key x.1 x.2) →
    (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum < q →
    rest.length < threshold →
    (∀ x ∈ rest, member x = true) →
    (∀ p ∈ (SumShares.indices shares).zip
        ((SumShares.factors shares).filterMap (·[j]?)),
      int4096.HonestShare (key :: rest) p.1
        (int4096.product (matrix.filterMap (·[j]?))) p.2) →
    before.length + 1 + after.length = ballots ∧
      n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum

/-- Shared arithmetic for ordinary and amended counts. The caller supplies
    the verified group's opening theorem for the reported column. -/
theorem marked_column {key threshold ballots i j n nonce bit : Nat}
    {matrix : List (List Cipher)} {shares : List SumShares.Share} {row : List Cipher}
    (atRow : matrix[i]? = some row) (mark : row[j]? = some (int4096.lifted key nonce bit))
    (opening : ∀ {openings : List (Nat × Nat)} {rest : List Nat},
      matrix.filterMap (·[j]?) = openings.map (fun x => int4096.lifted key x.1 x.2) →
      (openings.map Prod.snd).sum < q → rest.length < threshold →
      (∀ x ∈ rest, member x = true) →
      (∀ p ∈ (SumShares.indices shares).zip ((SumShares.factors shares).filterMap (·[j]?)),
        int4096.HonestShare (key :: rest) p.1 (int4096.product (matrix.filterMap (·[j]?))) p.2) →
      openings.length = ballots ∧ n = (openings.map Prod.snd).sum) :
    MarkedColumn key threshold ballots matrix shares i j n bit := by
  intro before after rest left right small degree members honest
  let openings := before ++ [(nonce, bit)] ++ after
  have encrypted : matrix.filterMap (·[j]?) =
      openings.map fun x => int4096.lifted key x.1 x.2 := by
    conv => lhs; arg 2; rw [← List.take_append_drop (i + 1) matrix]
    rw [List.take_add_one, atRow, List.filterMap_append, List.filterMap_append, left, right]
    simp only [openings, List.map_append, Option.toList_some, List.filterMap_cons, mark,
      List.filterMap_nil, List.map_cons, List.map_nil]
  have sum : (openings.map Prod.snd).sum =
      (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum := by
    simp only [openings, List.map_append, List.sum_append, List.map_cons, List.map_nil,
      List.sum_singleton]
  obtain ⟨count, total⟩ := opening encrypted (sum ▸ small) degree members honest
  exact ⟨by simpa only [openings, List.length_append, List.length_singleton] using count,
    total.trans sum⟩

def GroupEvidence.MarkedTotal (e : GroupEvidence t ri gi out reported) (i j n bit : Nat) : Prop :=
  MarkedColumn v.admitted.result.keys.joint d.election.authorities.threshold.toNat
    reported.1.ballots e.matrix e.shares i j n bit

/-- The distinguished slot supplies its own opening. Prefix and suffix
    preserve the other occurrences, even if two ciphertexts coincide. -/
theorem GroupEvidence.total_with_mark (e : GroupEvidence t ri gi out reported)
    {i j n nonce bit : Nat} {row : List Cipher}
    (atRow : e.matrix[i]? = some row)
    (mark : row[j]? = some (int4096.lifted v.admitted.result.keys.joint nonce bit))
    (claimed : reported.2[j]? = some n) :
    e.MarkedTotal i j n bit :=
  marked_column atRow mark (fun {_ _} => e.honest_total claimed)

/-- Registration determines inclusion and the position in the attachment,
    while the signed partition determines the group and the row. -/
private theorem locate (t : Checked v x) (returned : t.results[ri]? = some out)
    {b : Canvass.Ballot} (selected : b ∈ v.counted)
    {i : Nat} {item : LockedLog.Earlier} {part : Bytes}
    (attached : base.snapshot.ballots[Audit.headerIndex base.snapshot.rows b.position]? = some item)
    (atPart : item.parts[i]? = some part)
    (style : ∃ a, v.admitted.scan.final[b.handle]? = some a ∧
      (a.registration.style.ballot.contests.map ContestShape.id)[i]? = some out.contest) :
    ∃ gi reported, ∃ e : GroupEvidence t ri gi out reported, ∃ k : Nat, ∃ c : Contribution,
      (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? =
        some c ∧ c.ballot = b ∧ c.part = part := by
  obtain ⟨a, lookup, registered⟩ := style
  have eligible : participates v out.contest b = true := by
    rw [participates, lookup, Option.any_some]
    exact List.contains_iff_mem.mpr (List.mem_of_getElem? registered)
  obtain ⟨inputs, collected, _, ordered, _⟩ := t.group_partition out (List.mem_of_getElem? returned)
  obtain ⟨c, grouped, ballot⟩ :=
    List.mem_map.mp (ordered.mem_iff.mpr (List.mem_filter.mpr ⟨selected, eligible⟩))
  obtain ⟨reported, member, inside⟩ := List.mem_flatMap.mp grouped
  obtain ⟨gi, found⟩ := List.mem_iff_getElem?.mp member
  obtain ⟨e⟩ := t.atGroup returned found
  rw [Except.ok.inj (collected.symm.trans e.authenticated.2.2.2.2)] at inside
  obtain ⟨k, slot⟩ := List.mem_iff_getElem?.mp inside
  refine ⟨gi, reported, e, k, c, slot, ballot, ?_⟩
  obtain ⟨l, att, account, j, _, atB, atItem, acc, _, _, _, _, _, atSlot, unique⟩ :=
    e.verified.grouped.source (List.mem_filter.mp inside).1
  obtain ⟨_, _, _, _, _, _, _, index⟩ := v.ballot_at atB
  rw [← ballot, Audit.headerIndex, index] at attached
  cases Option.some.inj (atItem.symm.trans attached)
  rw [ballot, lookup] at acc
  cases Option.some.inj acc
  have name : e.verified.signed.body.contestId = out.contest :=
    (congrArg Result.contest e.result_eq).symm
  rw [← name] at registered
  rw [unique i registered] at atPart
  exact Option.some.inj (atSlot.symm.trans atPart)

end Tally

variable {pin code : Digest} {x y : AdmissionWire.Input} {s : Pending.Saved}
  {f : TallyReport.View .test pin code} {b : Canvass.Ballot}

private theorem registered_or_collision (r : Pending.Checked pin code y s)
    (listed : b ∈ f.closed.record.ballots)
    (location : (f.base.snapshot.rows.map RollPrefix.Row.raw)[b.position]? = some s.ballot.entry)
    {i : Nat} {id : Token} {hash : Digest} (ref : r.header.parts.val[i]? = some (id, hash)) :
    let index := Audit.headerIndex f.base.snapshot.rows b.position
    (f.base.snapshot.ballots[index]? = some s.ballot.body ∧
      ∃ a, f.closed.admitted.scan.final[b.handle]? = some a ∧
        (a.registration.style.ballot.contests.map ContestShape.id)[i]? = some id) ∨
    ∃ item, f.base.snapshot.ballots[index]? = some item ∧
      Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
        (item.header :: item.credential :: item.parts) := by
  obtain ⟨l, atBallot⟩ := List.mem_iff_getElem?.mp listed
  obtain ⟨row, entry, slot, decoded, kind, subject, _, index⟩ := f.closed.ballot_at atBallot
  rw [List.getElem?_map, slot, Option.map_some] at location
  have used : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok s.ballot.decoded := by
    rw [Option.some.inj location]; exact s.ballot.parsed
  cases Except.ok.inj (decoded.symm.trans used)
  obtain ⟨hl, _⟩ := List.getElem?_eq_some_iff.mp atBallot
  rw [f.closed.ballots_length] at hl
  have evidence : f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows b.position]? =
      some f.base.snapshot.ballots[l] := by rw [Audit.headerIndex, index, List.getElem?_eq_getElem hl]
  obtain ⟨h, old, next, reg, _, accepted⟩ :=
    f.closed.admitted.scan.steps.atHeader slot decoded kind evidence
  obtain ⟨signed⟩ := accepted.2.2.2.1
  obtain ⟨_, _, _, _, _, ⟨update⟩⟩ := r.authorized
  obtain ⟨original⟩ := update.checked.2.2.2.1
  rcases original.checked.same_attachments (left := s.ballot.body)
      (right := f.base.snapshot.ballots[l]) signed with same | collision
  · have owner : h.handle.val = b.handle := by
      simpa [Audit.subject, (BallotHeader.bind_ok accepted.1).2.2.2.2.2.2.2,
        BallotHeader.publicFields] using subject
    rw [owner] at reg
    obtain ⟨a, lookup, registered⟩ := Option.map_eq_some_iff.mp reg
    have header : r.header = signed.header := by
      obtain ⟨_, _, _, size, enc, _⟩ := BallotHeader.bind_ok r.bound
      have other := (BallotHeader.bind_ok signed.bound).2.2.2.2.1
      apply BallotHeader.codec.encode_injective
        (by rw [← enc]; exact Nat.lt_of_le_of_lt size (by decide))
      exact enc.symm.trans ((congrArg LockedLog.Earlier.header same.1).trans other)
    rw [header] at ref
    have ok := signed.verified
    unfold DraftBallot.checkParts at ok
    iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨u, valid, _⟩ := Profile.Checked.bind_ok.mp ok
    cases u
    refine .inl ⟨evidence.trans (congrArg some same.1.symm), a, lookup, ?_⟩
    rw [registered]
    have ids : signed.header.parts.val.map Prod.fst =
        old.registration.style.ballot.contests.map ContestShape.id :=
      (BallotPart.checkStyle_ok valid).2.1
    rw [← ids, List.getElem?_map, ref]
    rfl
  · exact .inr ⟨_, evidence, collision⟩

/-- The reported total belongs to the signed group containing the exact
    submission at this position. The alternative exhibits two distinct
    attachment strings with equal SHA-256, rather than assuming injectivity. -/
def TallyReport.View.IncludesMark (f : TallyReport.View .test pin code)
    (s : Pending.Saved) (id : Token) (part : Bytes) (j nonce bit : Nat) : Prop :=
  (∃ ri gi out reported, ∃ e : Tally.GroupEvidence f.tally ri gi out reported,
    ∃ k : Nat, ∃ c : Contribution, ∃ row : List Cipher, ∃ n : Nat,
      out.contest = id ∧
      (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? =
        some c ∧ c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧
      c.ballot ∈ f.closed.counted ∧ c.part = part ∧
      e.matrix[k]? = some row ∧
      row[j]? = some (int4096.lifted f.closed.admitted.result.keys.joint nonce bit) ∧
      reported.2[j]? = some n ∧ e.MarkedTotal k j n bit) ∨
  ∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
    Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
      (item.header :: item.credential :: item.parts)

private theorem counted_mark {final : Bytes} {i j nonce bit : Nat}
    {part : Bytes} {shape : ContestShape} {columns proofs limits : List Value}
    (r : Pending.Checked pin code y s)
    (counted : r.FinalDisposition x final .counted)
    (tally : TallyReport.read .test pin code final = .ok f)
    (atPart : s.ballot.body.parts[i]? = some part)
    (ref : r.header.parts.val[i]? = some (shape.id, digest part))
    (bound : BallotPart.bind shape (digest part) part =
      .ok (.array [.text shape.id.val, .array columns, .array proofs, .array limits, .array []]))
    (marked : columns[j]? =
      some (ciphertext (int4096.lifted f.closed.admitted.result.keys.joint nonce bit))) :
    f.IncludesMark s shape.id part j nonce bit := by
  obtain ⟨f', checked, _, location, _, _, _, b, listed, _, _, _, pos, tag, _, _, sel, _⟩ := counted
  cases Except.ok.inj (tally.symm.trans checked)
  have selected := sel.mp rfl
  rw [← pos] at location
  rcases registered_or_collision (f := f) r listed location ref with ⟨attached, style⟩ | collision
  · have declared : shape.id ∈ Tally.declared f.definition := by
      obtain ⟨a, _, slot⟩ := style
      obtain ⟨actual, member, named⟩ := List.mem_map.mp (List.mem_of_getElem? slot)
      obtain ⟨c, hc, source⟩ := (Definition.parse_shape_sources f.definition.parsed).2
        a.registration.style a.registration.listed actual member
      exact List.mem_map.mpr ⟨c, hc, (congrArg ContestShape.id source).trans named⟩
    have present : shape.id ∈ f.tally.results.map Tally.Result.contest := by
      rw [← List.count_pos_iff, f.tally.once, ite_eq_left declared]
      exact Nat.zero_lt_one
    obtain ⟨out, member, name⟩ := List.mem_map.mp present
    obtain ⟨ri, returned⟩ := List.mem_iff_getElem?.mp member
    rw [← name] at style
    obtain ⟨gi, reported, e, k, c, found, ballot, same⟩ :=
      Tally.locate f.tally returned selected attached atPart style
    obtain ⟨row, atRow, read⟩ := e.input_row found
    rw [same] at read
    have atCol := read_mark bound marked f.closed.admitted.result.keys.member read
    have width : reported.2.length = row.length :=
      e.opened.width.trans (SumAggregate.read_ok read).1.symm
    have hj : j < reported.2.length := by
      rw [width]; exact (List.getElem?_eq_some_iff.mp atCol).choose
    have claimed := List.getElem?_eq_getElem hj
    exact .inl ⟨ri, gi, out, reported, e, k, c, row, _, name, found, ballot ▸ pos,
      ballot ▸ tag, ballot ▸ selected, same, atRow, atCol, claimed,
      e.total_with_mark atRow atCol claimed⟩
  · rw [pos] at collision
    exact .inr collision

namespace DraftPresentation
open DraftBallot

/-- Compare the actual preimages of the independently authenticated election code.
    Ceremony attachments need not be identical across the two packets. -/
private theorem key_collision {handle : Digest}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credential)
    (different : a.snapshot.key ≠ f.closed.admitted.result.keys.joint) :
    Log.Collide a.request.history.keyInput
      (ElectionContext.keysInput
        (ElectionContext.roll (ElectionContext.definition pin) (digest f.base.snapshot.rollHead))
        f.closed.admitted.result.digest f.closed.admitted.result.keys) := by
  have same := a.bound.1.trans f.closed.admitted.pins.2.2.symm
  exact ⟨fun equal => different (ElectionContext.keysInput_fixes equal).2.2.2,
    Subtype.mk.inj same⟩

/-- The supplied pins suffice. The final registration determines the declared
    contest on the intact-attachment branch. Different joint keys require
    distinct election-code inputs that actually hash to the same digest. -/
theorem Position.reviewed_total_pinned {handle : Digest}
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
    let binding := BallotHeader.binding a.snapshot.binding.amendment checked.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let nonce := Nonce.derive .int4096 ctx (.enc p.index.toUInt64)
    ∃ r : ChoiceWire.Contest, ∃ part,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      s.ballot.body.parts[i]? = some part ∧
      checked.header.parts.val[i]? = some (shape.id, digest part) ∧
      ((a.snapshot.key = f.closed.admitted.result.keys.joint ∧
        f.IncludesMark s shape.id part p.index nonce.val (if id ∈ r.selected.val then 1 else 0)) ∨
       (a.snapshot.key ≠ f.closed.admitted.result.keys.joint ∧
        Log.Collide a.request.history.keyInput
          (ElectionContext.keysInput
            (ElectionContext.roll (ElectionContext.definition pin) (digest f.base.snapshot.rollHead))
            f.closed.admitted.result.digest f.closed.admitted.result.keys))) := by
  obtain ⟨out, _, body, _, header, counted, _, _, _, r, part, cols, proofs, limits, _, _,
    choice, atPart, ref, _, bound, _, marked, _⟩ :=
    p.final_response accepted resolved row active made taken routed saved checked position root
      hit read compared
  have attached := (congrArg (fun b : LockedLog.Earlier => b.parts[i]?) body).trans atPart
  have reference := (congrArg (fun h : BallotHeader => h.parts.val[i]?) header).trans ref
  refine ⟨r, part, choice, attached, reference, ?_⟩
  by_cases joint : a.snapshot.key = f.closed.admitted.result.keys.joint
  · refine .inl ⟨joint, ?_⟩
    rw [header]
    rw [joint] at marked
    exact counted_mark checked counted tally attached reference bound marked
  · exact .inr ⟨joint, key_collision a joint⟩

/-- Same-key specialization preserving the original interface. The declared
    contest premise is redundant by the registered-style check above. -/
theorem Position.reviewed_total {handle : Digest}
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
    (tally : TallyReport.read .test pin code final = .ok f)
    (_declared : shape.id ∈ Tally.declared f.definition)
    (joint : a.snapshot.key = f.closed.admitted.result.keys.joint) :
    let binding := BallotHeader.binding a.snapshot.binding.amendment checked.header
    let ctx : Nonce.Context := ⟨seed, binding.digest, shape.id⟩
    let nonce := Nonce.derive .int4096 ctx (.enc p.index.toUInt64)
    ∃ r : ChoiceWire.Contest, ∃ part,
      request.rows.find? (fun t => t.contestId == shape.id) = some r ∧
      s.ballot.body.parts[i]? = some part ∧
      checked.header.parts.val[i]? = some (shape.id, digest part) ∧
      f.IncludesMark s shape.id part p.index nonce.val (if id ∈ r.selected.val then 1 else 0) := by
  obtain ⟨r, part, choice, attached, reference, result⟩ :=
    p.reviewed_total_pinned accepted resolved row active made taken routed saved checked
      position root hit read compared tally
  exact ⟨r, part, choice, attached, reference, (result.resolve_right fun h => h.1 joint).2⟩

end DraftPresentation
end SafeVote.Format2
