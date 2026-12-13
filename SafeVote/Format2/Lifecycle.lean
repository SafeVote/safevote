import SafeVote.Format2.Canvass
import SafeVote.Format2.Cutoff
import SafeVote.Format2.Close
import SafeVote.Format2.Decision
import SafeVote.Sig.Keccak

/-! # Bounded public-tag audit through the close of canvass

This version-one reader ends exactly at the second close. It shares the
witnessed log, roll and admission proof with the pre-close reader. The
only additional input is an ordered stream of decision and close bodies.
No host-supplied positions, selections or alternative roots are used. -/
namespace SafeVote.Format2.Lifecycle
open Profile Canvass

structure Input where
  snapshot : Audit.Input
  bodies : List Bytes

structure Boundary where
  position : Nat
  entry : LogEntry
  body : Bytes
  /-- Reverse list of chunks, shared by the two immutable snapshots. -/
  chunks : List Bytes

structure Schedule where
  voting : Boundary
  canvass : Boundary
  ballots : List Canvass.Ballot
  decisions : List Ruling

def target (handles : List Bytes) (seen : List Canvass.Ballot) (d : Ruling) : Bool :=
  handles.contains d.handle && d.tracker.all fun t =>
    seen.any fun b => b.handle == d.handle && b.tracker == t

/-- Called only after the admission pass has authenticated all ballot
    bodies, credential changes, the exact ceremony, lock and any amendments.
    Each amendment contributes its signed body and complete successor in
    entry order (§8.1). For an unamended election the preset checked against
    the locked definition follows that definition in the fingerprint stream. -/
def schedule (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (raw : Bytes) (code : Digest) (handles : List Bytes) (x : Input)
    (amendments : List (Bytes × Bytes) := []) (lockPreset : Option Bytes := none) : Check Schedule := do
  let s := x.snapshot
  let mut ceremony := s.ceremonyBodies
  let mut ballots := s.ballots
  let mut remaining := x.bodies
  let mut voting := none
  let mut canvass := none
  let mut seen : List Canvass.Ballot := []
  let mut rulings := []
  let mut chunks := []
  let mut changes := amendments
  for row in s.rows, i in [:s.rows.length] do
    require canvass.isNone "close.order"
    let entry ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ row.raw
    let kind := entry.rowType.val
    let prior := chunks
    chunks := row.raw :: chunks
    if kind == "close-row" || kind == "decision" then
      let body :: more := remaining | throw "row.missing"
      remaining := more
      if kind == "close-row" then
        let b : Boundary := ⟨i, entry, body, prior⟩
        if voting.isNone then voting := some b else canvass := some b
      else
        let d ← Decision.verifyWith a valid 1 code entry body
        let r : Ruling := ⟨d.body.handle.val, d.body.tracker.map Subtype.val, d.body.status.val,
          d.body.reason.val⟩
        require (target handles seen r) "decision.target"
        rulings := r :: rulings
      chunks := body :: chunks
    else if kind == "ballot-header" then
      require voting.isNone "close.order"
      let b :: more := ballots | throw "row.missing"
      ballots := more
      seen := ⟨Audit.subject entry, entry.id.val, i⟩ :: seen
      chunks := b.parts.reverse ++ b.header :: chunks
    else if kind == "roll-amend" then
      let some (body,key) := row.replacement | throw "row.missing"
      chunks := key :: body :: chunks
    else if kind == "definition-amend" then
      let (body, definition) :: more := changes | throw "row.missing"
      changes := more
      chunks := definition :: body :: chunks
    else if kind == "lock" then
      chunks := s.rollHead :: (lockPreset.toList ++ raw :: s.lock :: chunks)
      for (leaf,credential) in s.roll do chunks := credential :: leaf :: chunks
    else if ["ceremony-commit","ceremony-share","ceremony-final"].contains kind then
      let body :: more := ceremony | throw "ceremony.incomplete"
      ceremony := more
      chunks := body :: chunks
    else throw "class.unsupported"
  let some v := voting | throw "close.order"
  let some c := canvass | throw "close.order"
  require (remaining.isEmpty && ballots.isEmpty && ceremony.isEmpty && changes.isEmpty)
    "encoding.shape"
  return ⟨v,c,seen.reverse,rulings.reverse⟩

def Boundary.prior (b : Boundary) (x : Input) :=
  (x.snapshot.rows.take b.position).map RollPrefix.Row.raw

def Boundary.stream (b : Boundary) : Sig.Keccak.Shake256 :=
  let initial := Sig.Keccak.Shake256.empty.update ("sv2/fingerprint".toUTF8.push 0)
  b.chunks.reverse.foldl Sig.Keccak.Shake256.update initial

def fingerprint (b : Boundary) : Bytes := b.stream.finish 48

/-- Preserve every unsupported fingerprint name for the reporting layer. -/
def checkHashes (hash : Unit → Bytes) (values : List (Cbor.Token × Bytes)) : Check (List String) := do
  let mut unknown := []
  for (k,v) in values do
    if k.val == "shake256-48" then
      require (v == hash ()) "log.fingerprint"
    else unknown := k.val :: unknown
  return unknown.reverse

def checkPrints (b : Boundary) := checkHashes (fun _ => fingerprint b)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}
  {d : Definition.Checked caps mode pin raw} {code : Digest} {x : Input}

abbrev Admitted (d : Definition.Checked caps mode pin raw) (code : Digest) (x : Input) :=
  Audit.Checked d code x.snapshot true

def handles (v : Admitted d code x) :=
  v.initialIndex.roster.map (fun r => r.leaf.handle.val)

private def certified (op : Check α) : Check { v // op = .ok v } :=
  match op with
  | .error e => .error e
  | .ok v => .ok ⟨v,rfl⟩

/-- The signed objects must occupy their exact positions in the same log.
    Keep these facts in the checked result for later tally proofs. -/
def Positioned (x : Input) (r : Schedule) : Prop :=
  r.voting.position < r.canvass.position ∧
  r.canvass.position + 1 = x.snapshot.rows.length ∧
  (x.snapshot.rows.map RollPrefix.Row.raw)[r.voting.position]? =
    some (LogEntry.codec.encode r.voting.entry) ∧
  (x.snapshot.rows.map RollPrefix.Row.raw)[r.canvass.position]? =
    some (LogEntry.codec.encode r.canvass.entry)

instance (x : Input) (r : Schedule) : Decidable (Positioned x r) := by
  unfold Positioned
  infer_instance

private def positions (x : Input) (r : Schedule) : Check (PLift (Positioned x r)) :=
  if ok : Positioned x r then .ok ⟨ok⟩ else .error "close.order"

structure Checked (d : Definition.Checked caps mode pin raw) (code : Digest) (x : Input) where
  admitted : Admitted d code x
  workload : Audit.Workload
  replayed : Audit.admissions d code x.snapshot true workload = .ok admitted
  valid : Authorities.validate d.election.authorities = .ok ()
  record : Schedule
  read : schedule d.election.authorities valid raw code (handles admitted) x
    (lockPreset := mode.presetBody) = .ok record
  positioned : Positioned x record
  voting : Close.Checked d.election.authorities 1 code "voting" (record.voting.prior x)
    record.voting.entry record.voting.body
  canvass : Close.Checked d.election.authorities 1 code "canvass" (record.canvass.prior x)
    record.canvass.entry record.canvass.body
  votingUnknown : List String
  canvassUnknown : List String
  votingPrints : checkPrints record.voting voting.fingerprints = .ok votingUnknown
  canvassPrints : checkPrints record.canvass canvass.fingerprints = .ok canvassUnknown

/-- The schedule and admission pass are separate. These checks apply to
    both the original and the amended schedule of authenticated bodies. -/
structure Certified (a : Authorities.Block) (code : Digest) (x : Input) (record : Schedule) where
  positioned : Positioned x record
  voting : Close.Checked a 1 code "voting" (record.voting.prior x)
    record.voting.entry record.voting.body
  canvass : Close.Checked a 1 code "canvass" (record.canvass.prior x)
    record.canvass.entry record.canvass.body
  votingUnknown : List String
  canvassUnknown : List String
  votingPrints : checkPrints record.voting voting.fingerprints = .ok votingUnknown
  canvassPrints : checkPrints record.canvass canvass.fingerprints = .ok canvassUnknown

def certify (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (x : Input) (record : Schedule) : Check (Certified a code x record) := do
  let pos ← positions x record
  let v := record.voting
  let c := record.canvass
  let voting ← Close.verifyWith a valid 1 code "voting" (v.prior x) v.entry v.body
  let canvass ← Close.verifyWith a valid 1 code "canvass" (c.prior x) c.entry c.body
  match pv : checkPrints v voting.fingerprints with
  | .error reason => throw reason
  | .ok vu =>
    match pc : checkPrints c canvass.fingerprints with
    | .error reason => throw reason
    | .ok cu => return ⟨pos.down,voting,canvass,vu,cu,pv,pc⟩

def verify (d : Definition.Checked caps mode pin raw) (code : Digest) (x : Input)
    (workload : Audit.Workload := .preview) : Check (Checked d code x) := do
  let bodyLimit := if workload = .county then 2 else 256
  require ((x.bodies.drop bodyLimit).isEmpty &&
    Audit.fits x.snapshot (x.bodies.foldl (fun n b => n + b.size) 0) workload) "limits.exceeded"
  let audit ← certified (Audit.admissions d code x.snapshot true workload)
  let a := d.election.authorities
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok _ =>
    match read : schedule a valid raw code (handles (x := x) audit.val) x
        (lockPreset := mode.presetBody) with
    | .error reason => throw reason
    | .ok record =>
      let closes ← certify a valid code x record
      return ⟨audit.val,workload,audit.property,valid,record,read,closes.positioned,closes.voting,
        closes.canvass,closes.votingUnknown,closes.canvassUnknown,closes.votingPrints,
        closes.canvassPrints⟩

def Checked.eligible (v : Checked d code x) : Canvass.Ballot → Bool :=
  Canvass.eligible (d.election.policy.acceptance == .reviewed) v.record.decisions
    (fun h => v.admitted.scan.final[h]?.bind (fun a => a.current.voidBefore))

def Checked.counted (v : Checked d code x) : List Canvass.Ballot :=
  Canvass.select (handles v.admitted) v.eligible v.record.ballots

theorem Checked.counted_iff_last (v : Checked d code x) (b : Canvass.Ballot) :
    b ∈ v.counted ↔ b.handle ∈ handles v.admitted ∧
      Last (fun a => a.handle == b.handle) (v.record.ballots.filter v.eligible) b :=
  Canvass.counted_iff_last

theorem Checked.no_duplicates (v : Checked d code x) :
    (v.counted.map Canvass.Ballot.handle).Nodup :=
  (Audit.Checked.roster_nodup v.replayed).sublist (Canvass.ordered _ _ _)

theorem Checked.closed_prefixes (v : Checked d code x) :
    v.voting.body.size.toNat = v.record.voting.position ∧
    v.canvass.body.size.toNat = v.record.canvass.position ∧
    v.voting.body.root.val = Log.mth (v.record.voting.prior x) ∧
    v.canvass.body.root.val = Log.mth (v.record.canvass.prior x) := by
  obtain ⟨lt, last, _⟩ := v.positioned
  refine ⟨v.voting.position.trans ?_, v.canvass.position.trans ?_,
    v.voting.rooted, v.canvass.rooted⟩
  all_goals simp only [Boundary.prior, List.length_map, List.length_take]; omega

theorem Checked.survives_voids (v : Checked d code x) (b : Canvass.Ballot)
    (selected : b ∈ v.counted) :
    ∀ ch ∈ v.admitted.view.witnessed.changes, ch.handle.val = b.handle →
      ch.effect = .voidEarlier → ch.position.toNat ≤ b.position := by
  obtain ⟨mem, _⟩ := (v.counted_iff_last b).mp selected
  obtain ⟨r, member, eq⟩ := List.mem_map.mp mem
  obtain ⟨account, found, _⟩ := v.admitted.scan.cutoff r member b.position
  rw [eq] at found
  apply (v.admitted.scan.lookup_cutoff found b.position).mp
  have ok : v.eligible b := (Canvass.counted_selected selected).2
  simp only [eligible, Canvass.eligible, Bool.and_eq_true, found, Option.bind_some] at ok
  have alive := ok.1.1
  cases h : account.current.voidBefore <;> simp [h] at alive ⊢
  exact alive

end SafeVote.Format2.Lifecycle
