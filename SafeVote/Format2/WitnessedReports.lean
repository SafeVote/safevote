import SafeVote.Format2.ShuffleChain
import SafeVote.Format2.BallotsRow
import SafeVote.Format2.OpenCountRow

/-! A final checkpoint over a contiguous open-path unit. The caller derives
the unit and input matrix from the counted ballots, authenticates the optional
sum prefix, and compares the reported plaintexts and counts with the openings. -/
namespace SafeVote.Format2.WitnessedReports
open Profile Cbor

structure UnitInput where
  stages : List OpenRow.Attachment
  openings : List OpenRow.Attachment
  ballots : Array BallotsRow.Attachment

structure Input extends UnitInput where
  counts : List TallyLog.Row
  note : Bytes
  sums : List TallyLog.Row := []

private def attachedRow (a : OpenRow.Attachment) : TallyLog.Row := ⟨a.entry,a.body⟩

private def ballotRow (a : BallotsRow.Attachment) : TallyLog.Row := ⟨a.entry,a.body⟩

def UnitInput.logRows (x : UnitInput) : List TallyLog.Row :=
  (x.stages ++ x.openings).map attachedRow ++ x.ballots.toList.map ballotRow

def Input.log (x : Input) : TallyLog.Input :=
  ⟨x.note, x.sums ++ x.toUnitInput.logRows ++ x.counts⟩

def UnitInput.fits (x : UnitInput) : Bool :=
  (x.stages.take 65).length ≤ 64 && (x.openings.take 65).length ≤ 64 && x.ballots.size ≤ 256 &&
    OpenRow.fits (x.stages ++ x.openings ++ x.ballots.toList.map (fun b => ⟨b.entry,b.body,#[]⟩))

private def advanceAttachment (s : Sig.Keccak.Shake256) (a : OpenRow.Attachment) :=
  a.chunks.foldl Sig.Keccak.Shake256.update (TallyLog.advance s (attachedRow a))

/-- §8.2 includes each named chunk immediately after the corresponding body. -/
def UnitInput.advance (x : UnitInput) (s : Sig.Keccak.Shake256) :=
  let s := (x.stages ++ x.openings).foldl advanceAttachment s
  x.ballots.foldl (fun st b => TallyLog.advance st (ballotRow b)) s

def Input.beforeCounts (x : Input) (s : Sig.Keccak.Shake256) :=
  x.toUnitInput.advance (x.sums.foldl TallyLog.advance s)

def fingerprints (b : CountPath.OpenBody) := b.prints.val.map (fun (id,val) => (id,val.val))

structure SignedCount (a : Authorities.Block) (code : Digest) where
  row : TallyLog.Row
  prior : Sig.Keccak.Shake256
  signed : OpenCountRow.Signed a code row.raw row.body
  unknown : List String
  fingerprints : Lifecycle.checkHashes (fun _ => prior.finish 48)
    (WitnessedReports.fingerprints signed.body) = .ok unknown

/-- Each signature comes from the corresponding row. Its fingerprint covers
the stream immediately before that row, including all earlier signed counts. -/
inductive Counts (a : Authorities.Block) (code : Digest) : Sig.Keccak.Shake256 →
    List TallyLog.Row → List (SignedCount a code) → Prop where
  | nil {s} : Counts a code s [] []
  | cons {rs bs} (head : SignedCount a code)
      (rest : Counts a code (TallyLog.advance head.prior head.row) rs bs) :
      Counts a code head.prior (head.row::rs) (head::bs)

private def walkCounts (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (s : Sig.Keccak.Shake256) (rows : List TallyLog.Row) :
    Check { out : List (SignedCount a code) // Counts a code s rows out } :=
  match rows with
  | [] => return ⟨[],.nil⟩
  | r :: rest => do
    let signed ← OpenCountRow.authenticateWith a valid code r.raw r.body
    let ⟨unknown,checked⟩ ← OpenRow.witness
      (Lifecycle.checkHashes (fun _ => s.finish 48) (fingerprints signed.body))
    let head : SignedCount a code := ⟨r,s,signed,unknown,checked⟩
    let tail ← walkCounts a valid code (TallyLog.advance s r) rest
    return ⟨head :: tail.val, .cons head tail.property⟩

def checkCounts (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (s : Sig.Keccak.Shake256) (rows : List TallyLog.Row) :
    Check { out : List (SignedCount a code) // Counts a code s rows out } := do
  require (TallyLog.fits ⟨.empty,rows⟩) "limits.exceeded"
  walkCounts a valid code s rows

variable {caps mode pin definition code base} {d : Definition.Checked caps mode pin definition}

def scope (v : Lifecycle.Checked d code base) (unit : Digest) : ShuffleChain.Scope :=
  ⟨code,v.canvass.body.root,unit,v.admitted.result.keys.jointBytes⟩

structure UnitChecked (v : Lifecycle.Checked d code base) (unit : Digest) (trackers : List Digest)
    (initial : ShuffleTranscript.Rows) (x : UnitInput) where
  stages : Array MixRow.Stage
  shuffled : ShuffleChain.Checked d.election.authorities (scope v unit) trackers initial stages x.stages
  final : MixRow.Stage
  last : stages.back? = some final
  tables : List OpenRow.GuardianTable
  signedTables : OpenRow.verifyTables d.election.authorities code final.output x.openings = .ok tables
  ballots : Array BallotsRow.Body
  signedBallots : BallotsRow.verify d.election.authorities code final.output x.ballots = .ok ballots

def verifyUnit (v : Lifecycle.Checked d code base) (unit : Digest) (trackers : List Digest)
    (initial : ShuffleTranscript.Rows) (x : UnitInput) :
    Check (UnitChecked v unit trackers initial x) := do
  require x.fits "limits.exceeded"
  let a := d.election.authorities
  let ⟨stages,shuffled⟩ ← ShuffleChain.verify a (scope v unit) trackers initial x.stages
  match last : stages.back? with
  | none => throw "tally.mixers"
  | some final =>
    let ⟨tables,opened⟩ ← OpenRow.witness (OpenRow.verifyTables a code final.output x.openings)
    let ⟨ballots,checked⟩ ← OpenRow.witness (BallotsRow.verify a code final.output x.ballots)
    return ⟨stages,shuffled,final,last,tables,opened,ballots,checked⟩

structure Verified (v : Lifecycle.Checked d code base) (unit : Digest) (trackers : List Digest)
    (initial : ShuffleTranscript.Rows) (contests : List Token) (x : Input)
    extends UnitChecked v unit trackers initial x.toUnitInput where
  anchored : TallyLog.Anchored v x.log
  reports : List (SignedCount d.election.authorities code)
  signedCounts : Counts d.election.authorities code (x.beforeCounts (TallyLog.start v)) x.counts reports
  covered : TallyLog.Coverage contests (reports.map (·.signed.body.contestId))

def Verified.counts {v : Lifecycle.Checked d code base} {u ts initial cs x}
    (h : Verified v u ts initial cs x) : List CountPath.OpenBody := h.reports.map (·.signed.body)

def verify (v : Lifecycle.Checked d code base) (unit : Digest) (trackers : List Digest)
    (initial : ShuffleTranscript.Rows) (contests : List Token) (x : Input) :
    Check (Verified v unit trackers initial contests x) := do
  require ((x.stages.take 65).length ≤ 64 && (x.openings.take 65).length ≤ 64 &&
    x.ballots.size ≤ 256 && (x.counts.take 257).length ≤ 256 && (x.sums.take 257).length ≤ 256)
    "limits.exceeded"
  require (!contests.isEmpty && (contests.take 257).length == x.counts.length) "tally.rows"
  let anchored ← TallyLog.anchor v x.log
  let checked ← verifyUnit v unit trackers initial x.toUnitInput
  let cs ← checkCounts d.election.authorities v.valid code (x.beforeCounts (TallyLog.start v)) x.counts
  let covered ← TallyLog.coverage contests (cs.val.map (·.signed.body.contestId))
  return ⟨checked,anchored,cs.val,cs.property,covered.down⟩

/-- One signed root binds the entire closed prefix and the ordered bytes of
the sum prefix, stages, openings, ballot reports and count reports. -/
theorem Verified.placement {v : Lifecycle.Checked d code base} {u ts initial cs x}
    (h : Verified v u ts initial cs x) :
    let first := v.admitted.view.witnessed.log.checkpoint
    h.anchored.log.checkpoint.size = first.size + x.log.rows.length ∧
    Log.mth ((x.log.entries base).take first.size) = first.root ∧
    (x.log.entries base).drop first.size =
      x.sums.map TallyLog.Row.raw ++ x.stages.map OpenRow.Attachment.entry ++
      x.openings.map OpenRow.Attachment.entry ++ x.ballots.toList.map BallotsRow.Attachment.entry ++
      x.counts.map TallyLog.Row.raw := by
  have anchored := TallyLog.Anchored.extends_canvass h.anchored
  refine ⟨anchored.1,anchored.2.1,?_⟩
  rw [← v.admitted.view.witnessed.length]
  simp [TallyLog.Input.entries,Input.log,UnitInput.logRows,List.append_assoc]
  rfl

end SafeVote.Format2.WitnessedReports
