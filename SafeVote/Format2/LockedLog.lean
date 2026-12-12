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

/-- The default reader stops before either close. The canvass reader only
    locates the lock here. Its caller must authenticate both close bodies,
    their order, signatures, roots and all intervening decisions. -/
def locate (c : Config) (rows : List RollPrefix.Row) (throughCanvass : Bool := false) :
    Check LogEntry := do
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
    if (t == "close-row" && !throughCanvass) || ["mix-row", "open-row", "ballots-row", "count-row", "export-row"].contains t then
      throw "close.order"
    if t == "definition-amend" then throw "class.unsupported"
    if t == "roll-amend" || t == "ballot-header" || t == "decision" || t == "close-row" then
      require e.critical "encoding.shape"
      require (e.version == c.version) "row.unknown-critical"
    else if e.critical then throw "row.unknown-critical"
  return lock

structure Checked (c : Config) (rows : List RollPrefix.Row) (note body : Bytes)
    (throughCanvass : Bool := false) where
  separated : c.separated = true
  frozen : c.history.amendments = []
  entry : LogEntry
  located : locate c rows throughCanvass = .ok entry
  locked : ElectionLock.Checked c.version c.history c.expected c.recordKeys ⟨entry, body⟩
  witnessed : RollPrefix.Prefix (c.context rows.length 1) c.trust c.rowKeys note rows

def authenticate (c : Config) (rows : List RollPrefix.Row) (note body : Bytes)
    (throughCanvass : Bool := false)
    (projection? : Option { es // RollPrefix.project rows = .ok es } := none) :
    Check (Checked c rows note body throughCanvass) := do
  require (rows.length < 2^64) "limits.exceeded"
  if separated : c.separated = true then
    if frozen : c.history.amendments = [] then
      match located : locate c rows throughCanvass with
      | .error code => throw code
      | .ok entry =>
        let locked ← ElectionLock.verify c.version c.history c.expected c.recordKeys ⟨entry, body⟩
        let witnessed ← RollPrefix.authenticate (c.context rows.length 1) c.trust c.rowKeys note rows projection?
        return ⟨separated, frozen, entry, located, locked, witnessed⟩
    else throw "class.unsupported"
  else throw "definition.invalid"

variable {c : Config} {rows : List RollPrefix.Row} {note body : Bytes}

/-- The committed entry bytes must form an exact prefix. Attachments and
    signatures on the two checkpoints are verified separately. -/
def rawPrefix (earlier later : List Bytes) : Bool :=
  later.take earlier.length == earlier

theorem rawPrefix_ok {earlier later : List Bytes} (ok : rawPrefix earlier later = true) :
    later.take earlier.length = earlier :=
  eq_of_beq ok

/-- Compare two complete views from the same configuration. Compare raw
    committed entries even when the later view has valid signatures. -/
def Checked.extendsView (_later : Checked c rows note body) {earlier : List RollPrefix.Row}
    {prior : Bytes} (_old : Checked c earlier prior body) : Bool :=
  rawPrefix (earlier.map RollPrefix.Row.raw) (rows.map RollPrefix.Row.raw)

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

/-- The credential in force changes only at the position of a replacement
    for this handle. The header provides the revision to be checked by admission. -/
def earlierSnapshot (c : Config) (leaf : Roll.Leaf) (current : Digest) (revision : UInt64) :=
  BallotContext.Request.snapshot ⟨c.history, c.version, c.style, leaf.handle, current, revision⟩

/-- One step per raw row, consuming all headers and selected changes in order.
    Every header is bound. Only ballots for this leaf require signatures and
    encrypted parts. A replacement changes the credential for later rows. -/
inductive Trace (c : Config) (leaf : Roll.Leaf) (budget : ContestRandomness.Budget) :
    Nat → Digest → List RollPrefix.Row → List Earlier → List Roll.Change → List Admission.Event →
    Prop where
  | nil {i current} : Trace c leaf budget i current [] [] [] []
  | ballot {i current row rows item headers changes es entry h}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h)
      (state : h.state = 0) (mine : h.handle = leaf.handle)
      (checked : SignedBallot.Checked (earlierSnapshot c leaf current h.revision) c.policy budget
        ⟨item.credential, entry, item.header, item.parts⟩)
      (tail : Trace c leaf budget (i + 1) current rows headers changes es) :
      Trace c leaf budget i current (row :: rows) (item :: headers) changes
        (.ballot h.revision :: es)
  | foreign {i current row rows item headers changes es entry h}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h)
      (state : h.state = 0) (other : h.handle ≠ leaf.handle)
      (empty : item.credential.size = 0 ∧ item.parts = [])
      (tail : Trace c leaf budget (i + 1) current rows headers changes es) :
      Trace c leaf budget i current (row :: rows) (item :: headers) changes es
  | replace {i current row rows headers change changes es entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (kind : entry.rowType.val = "roll-amend") (atIndex : change.position.toNat = i)
      (tail : Trace c leaf budget (i + 1) change.newId rows headers changes es) :
      Trace c leaf budget i current (row :: rows) headers (change :: changes)
        (.replace change.effect :: es)
  | skip {i current row rows headers changes es entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (other : entry.rowType.val ≠ "ballot-header")
      (tail : Trace c leaf budget (i + 1) current rows headers changes es) :
      Trace c leaf budget i current (row :: rows) headers changes es

private def scan (c : Config) (leaf : Roll.Leaf) (budget : ContestRandomness.Budget)
    (code : Digest) (pin : code = c.history.code) (goal : List Admission.Event → Prop)
    (i : Nat) (current : Digest) (acc : List Admission.Event) (rows : List RollPrefix.Row)
    (headers : List Earlier) (changes : List Roll.Change)
    (extend : ∀ es, Trace c leaf budget i current rows headers changes es →
      goal (acc.reverse ++ es)) : Check { es // goal es } :=
  match rows with
  | [] => match headers, changes with
    | [], [] => .ok ⟨acc.reverse, by simpa only [List.append_nil] using extend [] .nil⟩
    | _ :: _, _ => .error "encoding.shape"
    | [], _ :: _ => .error "amend.credential"
  | row :: rest =>
    match decoded : decode row with
    | .error e => .error e
    | .ok entry =>
      if kind : entry.rowType.val = "ballot-header" then
        match headers with
        | [] => .error "row.missing"
        | item :: tail =>
          match bound : BallotHeader.bind c.version code entry item.header with
          | .error e => .error e
          | .ok h =>
            have pinned : BallotHeader.bind c.version c.history.code entry item.header = .ok h :=
              pin ▸ bound
            if state : h.state = 0 then
              if mine : h.handle = leaf.handle then
                match SignedBallot.verifyBound (earlierSnapshot c leaf current h.revision)
                    c.policy budget ⟨item.credential, entry, item.header, item.parts⟩ h
                    pinned with
                | .error e => .error e
                | .ok checked =>
                  if !checked.originOK leaf.credentialId then .error "credential.type"
                  else scan c leaf budget code pin goal (i + 1) current (.ballot h.revision :: acc)
                    rest tail changes fun es later => by
                      rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                      exact extend _ (.ballot decoded pinned state mine checked later)
              else if empty : item.credential.size = 0 ∧ item.parts = [] then
                scan c leaf budget code pin goal (i + 1) current acc rest tail changes fun es later =>
                  extend es (.foreign decoded pinned state mine empty later)
              else .error "encoding.shape"
            else .error "ballot.state"
      else match changes with
        | change :: tail =>
          if atIndex : entry.rowType.val = "roll-amend" ∧ change.position.toNat = i then
            scan c leaf budget code pin goal (i + 1) change.newId (.replace change.effect :: acc)
              rest headers tail fun es later => by
                rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                exact extend _ (.replace decoded atIndex.1 atIndex.2 later)
          else scan c leaf budget code pin goal (i + 1) current acc rest headers (change :: tail)
            fun es later => extend es (.skip decoded kind later)
        | [] => scan c leaf budget code pin goal (i + 1) current acc rest headers []
            fun es later => extend es (.skip decoded kind later)

private def traceEvents (c : Config) (leaf : Roll.Leaf) (budget : ContestRandomness.Budget)
    (prior : List RollPrefix.Row) (headers : List Earlier) (changes : List Roll.Change) :
    Check { es // Trace c leaf budget 0 leaf.credentialId prior headers changes es } :=
  scan c leaf budget c.history.code rfl _ 0 leaf.credentialId [] prior headers changes fun _ h => h

def events (config : Config) (leaf : Roll.Leaf) (budget : ContestRandomness.Budget)
    (prior : List RollPrefix.Row) (headers : List Earlier) (changes : List Roll.Change) :
    Check (List Admission.Event) :=
  (traceEvents config leaf budget prior headers changes).map Subtype.val

theorem events_ok {leaf : Roll.Leaf} {budget : ContestRandomness.Budget} {headers : List Earlier}
    {changes : List Roll.Change} {es : List Admission.Event}
    (ok : events c leaf budget rows headers changes = .ok es) :
    Trace c leaf budget 0 leaf.credentialId rows headers changes es := by
  unfold events at ok
  cases h : traceEvents c leaf budget rows headers changes with
  | error => simp [h, Except.map] at ok
  | ok result =>
    simp only [h, Except.map, Except.ok.injEq] at ok
    exact ok ▸ result.property

/-- Ordered public projection on a fully decoded prefix. This specification
    is for reasoning about a successful trace, not for accepting log bytes. -/
def publicHeaders (raw : List Bytes) : List LogEntry :=
  raw.filterMap fun bytes =>
    match LogEntry.decode ⟨16, Log.maxEntryBytes⟩ bytes with
    | .error _ => none
    | .ok e => if e.rowType.val = "ballot-header" then some e else none

/-- The supplied bodies cover every header, even those for other handles. -/
theorem Trace.headers {leaf : Roll.Leaf} {budget : ContestRandomness.Budget}
    {i : Nat} {current : Digest} {headers : List Earlier} {changes : List Roll.Change}
    {es : List Admission.Event} (t : Trace c leaf budget i current rows headers changes es) :
    headers.map (fun h => sha h.header) =
      (publicHeaders (rows.map RollPrefix.Row.raw)).map (fun e => e.bodyDigest.val) := by
  induction t with
  | nil => rfl
  | ballot decoded bound _ _ _ _ ih | foreign decoded bound _ _ _ _ ih =>
    have ok := BallotHeader.bind_ok bound
    rw [List.map_cons, ih]
    simp [publicHeaders, decoded, ok.2.1, ok.2.2.2.2.2.1]
  | replace decoded kind _ _ ih => rw [ih]; simp [publicHeaders, decoded, kind]
  | skip decoded other _ ih => rw [ih]; simp [publicHeaders, decoded, other]

def publicRevisions (handle : Digest) (raw : List Bytes) : List Nat :=
  (publicHeaders raw).filterMap fun e =>
    match e.publicFields with
    | [.bytes subject, .bytes _, .uint _, .uint revision] =>
      if subject = handle.val then some revision.toNat else none
    | _ => none

theorem Trace.revisions {leaf : Roll.Leaf} {budget : ContestRandomness.Budget}
    {i : Nat} {current : Digest} {headers : List Earlier} {changes : List Roll.Change}
    {es : List Admission.Event} (t : Trace c leaf budget i current rows headers changes es) :
    Admission.revisions es = publicRevisions leaf.handle (rows.map RollPrefix.Row.raw) := by
  induction t with
  | nil => rfl
  | ballot decoded bound _ mine _ _ ih =>
    have ok := BallotHeader.bind_ok bound
    rw [Admission.revisions, ih]
    simp [publicRevisions, publicHeaders, decoded, ok.2.1, ok.2.2.2.2.2.2.2, BallotHeader.publicFields, mine]
  | foreign decoded bound _ other _ _ ih =>
    have ok := BallotHeader.bind_ok bound
    have ne := mt Subtype.ext other
    rw [ih]
    simp [publicRevisions, publicHeaders, decoded, ok.2.1, ok.2.2.2.2.2.2.2, BallotHeader.publicFields, ne]
  | replace decoded kind _ _ ih =>
    rw [Admission.revisions, ih]
    simp [publicRevisions, publicHeaders, decoded, kind]
  | skip decoded other _ ih =>
    rw [ih]
    simp [publicRevisions, publicHeaders, decoded, other]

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
            let ballot ← r.verifyBallot budget e
            return ⟨eq, member, prior, extracted, previous, accepted, permitted, fits, ballot⟩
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

/-- For the selected handle the raw prefix shows the gap-free sequence
    1 through n, and the verified ballot has revision n + 1. No supplied
    list of earlier headers or caller-provided revision determines n. -/
theorem Verified.revision_from_log {v : Checked c rows note body} {pos : Position}
    {headers : List Earlier} {path : Roll.Path} {budget : ContestRandomness.Budget}
    {e : SignedBallot.Evidence} (b : Verified v pos headers path budget e) :
    let rs := publicRevisions b.member.leaf.handle
      ((rows.take (pos.index rows.length)).map RollPrefix.Row.raw)
    rs = List.range' 1 rs.length ∧ b.ballot.ballot.header.revision.toNat = rs.length + 1 := by
  dsimp only
  rw [← (events_ok b.extracted).revisions]
  exact ⟨(Admission.sequence b.accepted).1, b.revision⟩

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
  exact ⟨by simpa using rawPrefix_ok v.extended, v.verified.recorded.1⟩

end SafeVote.Format2.LockedLog
