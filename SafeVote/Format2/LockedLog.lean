import SafeVote.Format2.ElectionLock
import SafeVote.Format2.RollPrefix
import SafeVote.Format2.Admission

/-! # Ballot verification at a witnessed log position

The host supplies the authenticated definition, ceremony results and exact
ceremony entry bytes, expected election code, and the effective style. This
module handles the unamended public-tag class up to the first close. It does
not verify the guardian ceremony, eligibility file or counting decisions. -/

namespace SafeVote.Format2.LockedLog
open Profile Cbor

structure Config where
  history : BallotContext.History
  ceremony : List Bytes
  expected : Digest
  version : UInt64
  units : List Token
  style : BallotStyle
  policy : SignedBallot.Policy
  replacement : Admission.Policy
  trust : Log.CheckpointTrust
  recordKeys : ElectionLock.Keys
  rowKeys : RollAmendment.Keys

def Config.context (c : Config) (index revision : Nat) : Roll.Context :=
  ⟨c.history, c.units, c.style, c.version, revision.toUInt64, index.toUInt64, c.policy,
    decide (c.replacement ≠ .single)⟩

/-- Remove just the two named slots. Any extra copy fails separation. -/
def Config.separated (c : Config) : Bool :=
  let k := c.recordKeys
  let keys := c.policy.authorities
  keys.contains k.issuer && keys.contains k.reviewer &&
    k.disjoint ((keys.erase k.issuer).erase k.reviewer)

private def decode (row : RollPrefix.Row) : Check LogEntry :=
  LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw

private def ceremonyType (t : String) : Bool :=
  ["ceremony-commit", "ceremony-share", "ceremony-final"].contains t

/-- Match the exact ordered external ceremony, followed immediately by
    the single lock. This is a partial, pre-close log reader. Never silently
    treat a definition change or a close as an irrelevant extension. -/
def locate (c : Config) (rows : List RollPrefix.Row) : Check LogEntry := do
  let mut rest := rows
  for raw in c.ceremony do
    let row :: tail := rest | throw "lock.order"
    let entry ← decode row
    require (row.raw == raw && ceremonyType entry.rowType.val && entry.critical &&
      entry.version == c.version) "lock.order"
    rest := tail
  let row :: afterLock := rest | throw "lock.order"
  let lock ← decode row
  require (lock.rowType.val == "lock") "lock.order"
  for later in afterLock do
    let e ← decode later
    let t := e.rowType.val
    require (t != "lock" && !ceremonyType t) "lock.order"
    if ["close-row", "mix-row", "open-row", "ballots-row", "count-row", "export-row"].contains t then
      throw "close.order"
    if t == "definition-amend" then throw "class.unsupported"
    if t == "roll-amend" || t == "ballot-header" || t == "decision" then
      require e.critical "encoding.shape"
      require (e.version == c.version) "row.unknown-critical"
    else if e.critical then throw "row.unknown-critical"
  return lock

structure Checked (c : Config) (rows : List RollPrefix.Row) (note body : Bytes) where
  separated : c.separated = true
  frozen : c.history.amendments = []
  entry : LogEntry
  located : locate c rows = .ok entry
  locked : ElectionLock.Checked c.version c.history c.expected c.recordKeys ⟨entry, body⟩
  witnessed : RollPrefix.Prefix (c.context rows.length 1) c.trust c.rowKeys note rows

def authenticate (c : Config) (rows : List RollPrefix.Row) (note body : Bytes) :
    Check (Checked c rows note body) := do
  require (rows.length < 2^64) "limits.exceeded"
  if separated : c.separated = true then
    if frozen : c.history.amendments = [] then
      match located : locate c rows with
      | .error code => throw code
      | .ok entry =>
        let locked ← ElectionLock.verify c.version c.history c.expected c.recordKeys ⟨entry, body⟩
        let witnessed ← RollPrefix.authenticate (c.context rows.length 1) c.trust c.rowKeys note rows
        return ⟨separated, frozen, entry, located, locked, witnessed⟩
    else throw "class.unsupported"
  else throw "definition.invalid"

variable {c : Config} {rows : List RollPrefix.Row} {note body : Bytes}

/-- Compare two complete views from the same configuration. Compare raw
    committed entries even when the later view has valid signatures. -/
def Checked.extendsView (_later : Checked c rows note body) {earlier : List RollPrefix.Row}
    {prior : Bytes} (_old : Checked c earlier prior body) : Bool :=
  (rows.take earlier.length).map RollPrefix.Row.raw == earlier.map RollPrefix.Row.raw

/-- Only the changes preceding this position can affect this ballot. -/
def Checked.before (v : Checked c rows note body) (handle : Digest) (i : Nat) :=
  (v.witnessed.forHandle handle).filter (fun change => change.position.toNat < i)

/-- Supply every earlier header in order. For the selected handle we
    additionally require the credential and all encrypted contest parts.
    The entry always comes from the witnessed sequence. -/
structure Earlier where
  header : Bytes
  credential : Bytes := .empty
  parts : List Bytes := []

def events (config : Config) (leaf : Roll.Leaf) (budget : ContestRandomness.Budget)
    (prior : List RollPrefix.Row) (headers : List Earlier) (changes : List Roll.Change) :
    Check (List Admission.Event) := do
  let mut current := leaf.credentialId
  let code := config.history.code
  let mut rest := headers
  let mut pending := changes
  let mut result := []
  for row in prior, i in [:prior.length] do
    let entry ← decode row
    if entry.rowType.val == "ballot-header" then
      let item :: tail := rest | throw "row.missing"
      rest := tail
      let h ← BallotHeader.bind config.version code entry item.header
      require (h.state == 0) "ballot.state"
      if h.handle == leaf.handle then
        let request : BallotContext.Request :=
          ⟨config.history, config.version, config.style, leaf.handle, current, h.revision⟩
        let _ ← SignedBallot.verify request.snapshot config.policy budget
          ⟨item.credential, entry, item.header, item.parts⟩
        result := Admission.Event.ballot h.revision :: result
      else
        -- Only the entry-bound header is consumed for a different handle.
        require (item.credential.size == 0 && item.parts.isEmpty) "encoding.shape"
    else if entry.rowType.val == "roll-amend" then
      if let change :: tail := pending then
        if change.position.toNat == i then
          current := change.newId
          result := Admission.Event.replace change.effect :: result
          pending := tail
  require rest.isEmpty "encoding.shape"
  require pending.isEmpty "amend.credential"
  return result.reverse

/-- Proposed at the end of the snapshot, or already recorded at a
    particular zero-based index. Only the latter proves recording. -/
inductive Position where
  | proposed
  | recorded (index : Nat)

def Position.index (p : Position) (size : Nat) : Nat :=
  match p with
  | .proposed => size
  | .recorded i => i

def Position.Matches (p : Position) (rs : List RollPrefix.Row) (e : LogEntry) : Prop :=
  match p with
  | .proposed => True
  | .recorded i => (rs[i]?).map RollPrefix.Row.raw = some (LogEntry.codec.encode e)

instance (p : Position) (rs : List RollPrefix.Row) (e : LogEntry) : Decidable (p.Matches rs e) := by
  cases p <;> unfold Position.Matches <;> infer_instance

structure Verified (v : Checked c rows note body) (pos : Position)
    (headers : List Earlier) (path : Roll.Path) (budget : ContestRandomness.Budget)
    (e : SignedBallot.Evidence) where
  matchesEntry : pos.Matches rows e.entry
  member : Roll.Member c.units c.history.rollHeadDigest path
  prior : List Admission.Event
  extracted : events c member.leaf budget
    (rows.take (pos.index rows.length)) headers (v.before member.leaf.handle (pos.index rows.length))
      = .ok prior
  previous : Admission.State
  accepted : Admission.run c.replacement Admission.initial prior = .ok previous
  permitted : Admission.allowed c.replacement previous = true
  fits : previous.ballots + 1 < 2^64
  ballot : Roll.Checked (c.context (pos.index rows.length) (previous.ballots + 1)) path
    (v.before member.leaf.handle (pos.index rows.length)) budget e

def Checked.verify (v : Checked c rows note body) (pos : Position)
    (headers : List Earlier) (path : Roll.Path) (budget : ContestRandomness.Budget)
    (e : SignedBallot.Evidence) : Check (Verified v pos headers path budget e) := do
  if eq : pos.Matches rows e.entry then
    let i := pos.index rows.length
    require (i < 2^64) "limits.exceeded"
    let member ← Roll.checkPath c.units c.history.rollHeadDigest path
    let changes := v.before member.leaf.handle i
    match extracted : events c member.leaf budget (rows.take i) headers changes with
    | .error code => throw code
    | .ok prior =>
      match accepted : Admission.run c.replacement Admission.initial prior with
      | .error code => throw code
      | .ok previous =>
        if permitted : Admission.allowed c.replacement previous = true then
          if fits : previous.ballots + 1 < 2^64 then
            let ctx := c.context i (previous.ballots + 1)
            let r ← Roll.resolveMember ctx member changes
            let signed ← SignedBallot.verify r.request.snapshot ctx.policy budget e
            return ⟨eq, member, prior, extracted, previous, accepted, permitted, fits, r, signed⟩
          else throw "ballot.revision"
        else throw "ballot.replacement"
  else throw "log.inclusion"

/-- Revision is derived from the preceding ballots of this handle. -/
theorem Verified.revision {v : Checked c rows note body} {pos : Position} {headers : List Earlier}
    {path : Roll.Path} {budget : ContestRandomness.Budget} {e : SignedBallot.Evidence}
    (b : Verified v pos headers path budget e) :
    b.ballot.ballot.header.revision.toNat = (Admission.revisions b.prior).length + 1 := by
  have count := (Admission.sequence b.accepted).2
  simp only [Admission.initial, Nat.zero_add] at count
  rw [b.ballot.identity.2.2.2.1]
  change (b.previous.ballots + 1).toUInt64.toNat = _
  rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt b.fits, count]

/-- A recorded ballot's exact entry, including the digest of the signed
    body, is at the claimed position of this witnessed snapshot. -/
theorem Verified.recorded {v : Checked c rows note body} {i : Nat} {headers : List Earlier}
    {path : Roll.Path} {budget : ContestRandomness.Budget} {e : SignedBallot.Evidence}
    (b : Verified v (.recorded i) headers path budget e) :
    (rows.map RollPrefix.Row.raw)[i]? = some (LogEntry.codec.encode e.entry) ∧
    e.entry.bodyDigest.val = sha e.headerBody ∧
    Log.mth (rows.map RollPrefix.Row.raw) = v.witnessed.log.checkpoint.root :=
  ⟨by rw [List.getElem?_map]; exact b.matchesEntry,
    (BallotHeader.bind_ok b.ballot.ballot.bound).2.2.2.2.2.1, v.witnessed.root⟩

/-- A voter retaining an earlier view can check recording at any later
    position. Intervening ballots and credential changes must be replayed
    up to the actual index, rather than inferred from the older view. -/
structure Confirmation (later : Checked c rows note body) {prior : Bytes}
    {earlier : List RollPrefix.Row} (old : Checked c earlier prior body)
    (i : Nat) (headers : List Earlier) (path : Roll.Path) (budget : ContestRandomness.Budget)
    (e : SignedBallot.Evidence) where
  extended : later.extendsView old = true
  afterView : earlier.length ≤ i
  verified : Verified later (.recorded i) headers path budget e

def Checked.confirm (later : Checked c rows note body) {prior : Bytes}
    {earlier : List RollPrefix.Row} (old : Checked c earlier prior body)
    (i : Nat) (headers : List Earlier) (path : Roll.Path) (budget : ContestRandomness.Budget)
    (e : SignedBallot.Evidence) :
    Check (Confirmation later old i headers path budget e) := do
  if extended : later.extendsView old = true then
    if afterView : earlier.length ≤ i then
      return ⟨extended, afterView, ← later.verify (.recorded i) headers path budget e⟩
    else throw "log.inclusion"
  else throw "log.consistency"

theorem Confirmation.preserves {later : Checked c rows note body} {prior : Bytes}
    {earlier : List RollPrefix.Row} {old : Checked c earlier prior body}
    {i : Nat} {headers : List Earlier} {path : Roll.Path} {budget : ContestRandomness.Budget}
    {e : SignedBallot.Evidence} (v : Confirmation later old i headers path budget e) :
    (rows.map RollPrefix.Row.raw).take earlier.length = earlier.map RollPrefix.Row.raw ∧
    (rows.map RollPrefix.Row.raw)[i]? = some (LogEntry.codec.encode e.entry) := by
  have same := v.extended
  unfold Checked.extendsView at same
  rw [← List.map_take]
  exact ⟨eq_of_beq same, v.verified.recorded.1⟩

end SafeVote.Format2.LockedLog
