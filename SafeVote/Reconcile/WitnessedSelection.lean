import SafeVote.Reconcile.Selection
import SafeVote.Format2.SumInput

/-! A private experiment on the test profile's closed public-tag log.
The admission pass authenticates every return, including the losing ones.
There is no public serialization or path from this relation to decryption. -/
namespace SafeVote.Reconcile.WitnessedSelection
open Format2 Selection
open Profile (Bytes Cipher sha)
open Hash.Sha256.Hex (encode)

variable {caps : Definition.Caps} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps .test pin raw} {x : Lifecycle.Input}

/-- The independently retained checkpoint *through* the canvass entry. -/
structure Head where
  size : Nat
  root : Bytes
  deriving DecidableEq

def head (v : Lifecycle.Checked d code x) : Head :=
  let cp := v.admitted.view.witnessed.log.checkpoint
  ⟨cp.size, cp.root⟩

/-- Only fields with an authenticated counterpart go here. A public handle
is a synthetic person identifier, never evidence of a civil identity. The
grant intervals and receipt time remain private, independently trusted inputs. -/
structure Admission where
  tracker : String
  person : String
  credential : String
  revision : Nat
  style : String
  channel : Channel
  vector : List Cipher
  deriving DecidableEq

def project (a : Submission) : Admission :=
  ⟨a.row.id, a.row.person, a.row.token, a.row.serial, a.row.style, a.row.channel, a.vector⟩

def signed (code : Digest) (h : BallotHeader) (columns : List Cipher) : Admission :=
  ⟨encode (sha (BallotHeader.signingInput 1 code h)), encode h.handle.val,
   encode h.credentialId.val, h.revision.toNat, h.styleId.val, .remote, columns⟩

def extract (code : Digest) (shape : ContestShape) (item : LockedLog.Earlier) :
    Check Admission := do
  let .ok h := BallotHeader.codec.decode ⟨16,headerLimit⟩ item.header | throw "invalid-header"
  let [part] := item.parts | throw "unsupported-inventory"
  return signed code h (← SumAggregate.read shape part)

/-- A single style must cover *all* the returns. Other uncast styles in
the same unit are harmless. Accept no adjudications in this experiment. -/
def Context (v : Lifecycle.Checked d code x) (s : Snapshot) : Prop :=
  s.definition = encode pin.val ∧ s.plan.election = encode code.val ∧
  d.election.units.map (·.val) = [s.district] ∧ d.election.contests.length = 1 ∧
  d.election.policy.acceptance = .auto ∧ v.record.decisions = [] ∧
  v.votingUnknown = [] ∧ v.canvassUnknown = []

instance (v : Lifecycle.Checked d code x) (s : Snapshot) : Decidable (Context v s) := by
  unfold Context
  infer_instance

structure Remote (v : Lifecycle.Checked d code x) (anchor : Head) (s : Snapshot)
    (submissions : List Submission) where
  pinned : head v = anchor
  context : Context v s
  style : Definition.Style
  chosen : d.election.styles.filter (fun a => a.ballot.id.val == s.style) = [style]
  shape : ContestShape
  single : style.ballot.contests = [shape]
  width : s.width = shape.columns
  aligned : x.snapshot.ballots.mapM (extract code shape) = .ok (submissions.map project)

def checkRemote (v : Lifecycle.Checked d code x) (anchor : Head) (s : Snapshot)
    (submissions : List Submission) : Check (Remote v anchor s submissions) := do
  if pinned : head v = anchor then
    if context : Context v s then
      match chosen : d.election.styles.filter (fun a => a.ballot.id.val == s.style) with
      | [style] =>
        match single : style.ballot.contests with
        | [shape] =>
          if width : s.width = shape.columns then
            match read : x.snapshot.ballots.mapM (extract code shape) with
            | .error reason => throw reason
            | .ok rows =>
              if same : rows = submissions.map project then
                return ⟨pinned, context, style, chosen, shape, single, width, same ▸ read⟩
              else throw "unwitnessed-inventory"
          else throw "invalid-width"
        | _ => throw "unsupported-inventory"
      | _ => throw "unsupported-inventory"
    else throw "invalid-context"
  else throw "wrong-checkpoint"

structure Checked (v : Lifecycle.Checked d code x) (anchor : Head) (s : Snapshot) (c : Claim)
    extends Remote v anchor s s.submissions where
  selection : Selection.Verified s c

def verify (v : Lifecycle.Checked d code x) (anchor : Head) (s : Snapshot) (c : Claim) :
    Check (Checked v anchor s c) := do
  return ⟨← checkRemote v anchor s s.submissions, ← Selection.verify s c⟩

private theorem alignment {items : List LockedLog.Earlier} {rows : List Submission}
    {shape : ContestShape} (ok : items.mapM (extract code shape) = .ok (rows.map project)) :
    items.length = rows.length ∧ ∀ (i : Nat) item a, items[i]? = some item → rows[i]? = some a →
      extract code shape item = .ok (project a) := by
  induction items generalizing rows with
  | nil => cases rows with
    | nil => simp
    | cons => cases ok
  | cons item items ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨first,one,rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail,more,last⟩ := Profile.Checked.bind_ok.mp rest
    have eq := Profile.Checked.pure_ok.mp last
    cases rows with
    | nil => cases eq
    | cons a rows =>
      obtain ⟨rfl,rfl⟩ := List.cons.inj eq
      obtain ⟨len,aligned⟩ := ih more
      refine ⟨by simp [len],?_⟩
      intro i b r hb hr
      cases i with
      | zero => cases Option.some.inj hb; cases Option.some.inj hr; exact one
      | succ i => exact aligned i b r hb hr

variable {v : Lifecycle.Checked d code x} {anchor : Head} {s : Snapshot} {c : Claim}

theorem Checked.coverage (ok : Checked v anchor s c) :
    v.record.ballots.length = s.submissions.length ∧
    v.record.ballots.Pairwise (fun a b => a.position < b.position) :=
  ⟨v.ballots_length.trans (alignment ok.aligned).1, v.ballots_ordered⟩

private theorem parsed {version : UInt64} {entry : LogEntry} {body : Bytes} {h : BallotHeader}
    (bound : BallotHeader.bind version code entry body = .ok h) :
    BallotHeader.codec.decode ⟨16,headerLimit⟩ body = .ok h := by
  unfold BallotHeader.bind at bound
  iterate 4 (split at bound; · cases bound)
  split at bound
  · cases bound
  next _ read =>
    split at bound
    · cases bound
    split at bound
    · cases bound; exact read
    · cases bound

private theorem extracted {item : LockedLog.Earlier} {a : Submission} {h : BallotHeader}
    {shape : ContestShape}
    (decoded : BallotHeader.codec.decode ⟨16,headerLimit⟩ item.header = .ok h)
    (eq : extract code shape item = .ok (project a)) :
    project a = signed code h a.vector ∧
    ∃ part, item.parts = [part] ∧ SumAggregate.read shape part = .ok a.vector := by
  unfold extract at eq
  rw [decoded] at eq
  simp only at eq
  split at eq
  next part singleton =>
    obtain ⟨cols,read,last⟩ := Profile.Checked.bind_ok.mp eq
    have same := (Profile.Checked.pure_ok.mp last).symm
    have vectors : a.vector = cols := congrArg Admission.vector same
    subst cols
    exact ⟨same,part,singleton,read⟩
  next => cases eq

private abbrev config (v : Lifecycle.Checked d code x) :=
  d.config (Audit.inputs x.snapshot code v.admitted.result) v.admitted.seed

/-- At every index, the same signed header and admitted part supply the
private identity fields and ciphertexts. The proof is under the joint key
of the verified ceremony. No equality of public and private winners is assumed. -/
theorem Checked.source (ok : Checked v anchor s c) {i : Nat} {b : Canvass.Ballot}
    {a : Submission} (atBallot : v.record.ballots[i]? = some b)
    (atSubmission : s.submissions[i]? = some a) :
    ∃ (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
      (old next : Audit.Account (config v) d.election.styles) (part : Bytes) (digest : Digest),
      (x.snapshot.rows.map RollPrefix.Row.raw)[b.position]? = some (LogEntry.codec.encode entry) ∧
      x.snapshot.ballots[i]? = some item ∧ Audit.Ballot Audit.work entry item h old next ∧
      b.tracker = sha (BallotHeader.signingInput 1 code h) ∧
      project a = signed code h a.vector ∧ item.parts = [part] ∧
      h.parts.val[0]? = some (ok.shape.id,digest) ∧ sha part = digest.val ∧
      ContestProof.verify ok.shape Audit.work (BallotHeader.binding code h).digest
        v.admitted.result.keys.joint digest part = .ok () ∧
      SumAggregate.read ok.shape part = .ok a.vector := by
  obtain ⟨row,entry,atRow,decoded,kind,_,tracker,index⟩ := v.ballot_at atBallot
  obtain ⟨hi,_⟩ := List.getElem?_eq_some_iff.mp atBallot
  rw [v.ballots_length] at hi
  have atItem := List.getElem?_eq_getElem hi
  have evidence : x.snapshot.ballots[Audit.headerIndex x.snapshot.rows b.position]? =
      some x.snapshot.ballots[i] := by rw [Audit.headerIndex,index]; exact atItem
  obtain ⟨h,old,next,_,_,accepted⟩ := v.admitted.scan.steps.atHeader atRow decoded kind evidence
  have bound := BallotHeader.bind_ok accepted.1
  obtain ⟨same,part,parts,read⟩ := extracted (parsed accepted.1)
    ((alignment ok.aligned).2 _ _ _ atItem atSubmission)
  obtain ⟨signedBallot⟩ := accepted.2.2.2.1
  have header : signedBallot.header = h := Except.ok.inj (signedBallot.bound.symm.trans accepted.1)
  have checked := signedBallot.verified
  rw [header] at checked
  have named : h.styleId = old.registration.style.ballot.id := by
    have proof := checked
    unfold DraftBallot.checkParts at proof
    iterate 6 obtain ⟨_,_,proof⟩ := Profile.Checked.bind_ok.mp proof
    obtain ⟨u,style,_⟩ := Profile.Checked.bind_ok.mp proof
    cases u
    exact (BallotPart.checkStyle_ok style).1
  have useStyle : old.registration.style = ok.style := by
    apply List.mem_singleton.mp
    rw [← ok.chosen]
    apply List.mem_filter.mpr
    have matchStyle : a.row.style = h.styleId.val := congrArg Admission.style same
    refine ⟨old.registration.listed, ?_⟩
    have mem := List.mem_of_getElem? atSubmission
    rw [← named, ← matchStyle, (ok.selection.shape a mem).2.1]
    exact beq_self_eq_true _
  have slot : old.registration.style.ballot.contests[0]? = some ok.shape := by
    rw [useStyle,ok.single]; rfl
  have partAt : x.snapshot.ballots[i].parts[0]? = some part := by rw [parts]; rfl
  obtain ⟨digest,atDigest,hash,proof⟩ := DraftBallot.checkParts_at checked slot partAt
  refine ⟨entry,_,h,old,next,part,digest,?_,atItem,accepted,?_,same,parts,atDigest,hash,?_,read⟩
  · rw [List.getElem?_map,atRow,Option.map_some,(LogEntry.decode_ok decoded).1]
  · rw [← v.admitted.pins.2.2]
    exact tracker.symm.trans bound.2.2.2.2.2.2.1
  · conv => lhs; arg 3; rw [← v.admitted.pins.2.2]
    exact proof

/-- A selected identifier cannot also include a losing row: checked
return identifiers are unique across the whole inventory. -/
private theorem sameId (ok : Selection.Verified s c) {a b : Submission}
    (ha : a ∈ s.submissions) (hb : b ∈ s.submissions) (eq : a.row.id = b.row.id) : a = b := by
  have ids := ok.batch.ids
  rw [ok.rows,List.map_map] at ids
  obtain ⟨i,hi,rfl⟩ := List.mem_iff_getElem.mp ha
  obtain ⟨j,hj,rfl⟩ := List.mem_iff_getElem.mp hb
  have ij : i = j := by
    apply (ids.getElem_inj (hi := by simpa using hi) (hj := by simpa using hj)).mp
    rw [List.getElem_map,List.getElem_map]
    exact eq
  subst j
  rfl

/-- Filtering the original, authenticated admissions by the privately
verified winner IDs gives exactly the claimed encrypted columns. -/
theorem Checked.aggregate (ok : Checked v anchor s c) {rows : List Admission}
    (read : x.snapshot.ballots.mapM (extract code ok.shape) = .ok rows) :
    c.aggregate = Profile.Columns.combine ok.shape.columns
      ((rows.filter fun a => c.ids.contains a.tracker).map Admission.vector) := by
  have picked : (s.submissions.filter fun a => c.ids.contains a.row.id) =
      winners s ok.selection.batch := by
    apply List.filter_congr
    intro a ha
    apply Bool.eq_iff_iff.mpr
    rw [List.contains_iff_mem,ok.selection.selected,List.mem_map]
    constructor
    · rintro ⟨b,hb,eq⟩
      obtain ⟨mem,kept⟩ := List.mem_filter.mp hb
      rwa [← sameId ok.selection mem ha eq]
    · exact fun yes => ⟨a,List.mem_filter.mpr ⟨ha,yes⟩,rfl⟩
  rw [Except.ok.inj (read.symm.trans ok.aligned), List.filter_map, List.map_map,
    ok.selection.combined, ok.width, ← picked]
  rfl

end SafeVote.Reconcile.WitnessedSelection
