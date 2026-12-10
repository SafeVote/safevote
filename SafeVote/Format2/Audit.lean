import SafeVote.Format2.Ceremony
import SafeVote.Format2.AccountIndex

/-! # All-handle admission audit for a small pre-close snapshot

Replay the signed ceremony and authenticate one lock and witnessed log. Check
the whole public roll, including credentials of nonvoters. For each leaf,
replay the complete log from its initial credential under its own style.
This bounded reference scan is quadratic. It does not check registration
against a private voter file, checkpoint freshness, decisions or counting. -/

namespace SafeVote.Format2.Audit
open Profile

/-- All leaves and initial credentials in roll order. All ballot header
    bodies, credentials and encrypted parts in log order, without a filter. -/
structure Input where
  rows : List RollPrefix.Row
  ceremonyBodies : List Bytes
  note : Bytes
  lock : Bytes
  rollHead : Bytes
  roll : List (Bytes × Bytes)
  ballots : List LockedLog.Earlier

/-- Local limits on the reference workload, independent of election rules.
    Limit the list dimensions before traversing their contents. -/
def fits (x : Input) : Bool := Id.run do
  unless (x.rows.take 257).length ≤ 256 && (x.ceremonyBodies.take 257).length ≤ 256 &&
      (x.roll.take 65).length ≤ 64 && (x.ballots.take 257).length ≤ 256 do return false
  let mut size := x.note.size + x.lock.size + x.rollHead.size
  for b in x.ceremonyBodies do size := size + b.size
  for r in x.rows do
    size := size + r.raw.size
    if let some (b, k) := r.replacement then size := size + b.size + k.size
  for (leaf, credential) in x.roll do size := size + leaf.size + credential.size
  let mut remaining := 4096
  for b in x.ballots do
    size := size + b.header.size + b.credential.size
    for part in b.parts do
      if remaining == 0 then return false
      remaining := remaining - 1
      size := size + part.size
  return size ≤ 4 * 1024 * 1024

def Input.headers (x : Input) := LockedLog.publicHeaders (x.rows.map RollPrefix.Row.raw)

/-- A malformed projection cannot name a 32-byte roll handle. The event
    reader also binds the complete public fields to the supplied body. -/
def subject (e : LogEntry) : Bytes :=
  match e.publicFields with
  | [.bytes who, .bytes _, .uint _, .uint _] => who
  | _ => .empty

/-- Keep every header in order. The verifier for this leaf receives full
    evidence for its own ballots and only the bound body for other handles. -/
private def project (x : Input) (headers : List LogEntry) (handle : Digest) :
    List LockedLog.Earlier :=
  headers.zipWith (fun e b =>
    if subject e == handle.val then b else {header := b.header}) x.ballots

def Input.forHandle (x : Input) := project x x.headers

def work : ContestRandomness.Budget := ⟨2048, 16384⟩

def selected (changes : List Roll.Change) (leaf : Roll.Leaf) :=
  changes.filter fun change => change.handle == leaf.handle

structure Replayed (c : LockedLog.Config) (styles : List Definition.Style)
    (x : Input) (changes : List Roll.Change) (pair : Bytes × Bytes) where
  leaf : Roll.Leaf
  read : Roll.readLeaf pair.1 = .ok leaf
  key : Credential
  initial : Credential.read c.policy.allowed c.policy.authorities leaf.credentialId pair.2 = .ok key
  style : Definition.Style
  listed : style ∈ styles
  styled : style.ballot.id = leaf.styleId
  assigned : style.units.contains leaf.unitId.val = true
  current : Roll.Current
  chain : Roll.Chain (LockedLog.Config.context {c with style := style.ballot} x.rows.length 1) leaf.handle (Roll.initial leaf)
    (selected changes leaf) current
  events : List Admission.Event
  trace : LockedLog.Trace {c with style := style.ballot} leaf work 0 leaf.credentialId x.rows
    (x.forHandle leaf.handle) (selected changes leaf) events
  last : Admission.State
  admitted : Admission.run c.replacement Admission.initial events = .ok last

private def replayRegistered (c : LockedLog.Config) (styles : List Definition.Style) (x : Input)
    (changes : List Roll.Change) (headers : List LogEntry) (same : headers = x.headers)
    (r : Registration c styles) : Check (Replayed c styles x changes r.pair) := do
  let cs := selected changes r.leaf
  let config := {c with style := r.style.ballot}
  let chain ← Roll.replay (config.context x.rows.length 1) r.leaf.handle (Roll.initial r.leaf) cs
  match traced : LockedLog.events config r.leaf work x.rows
      (project x headers r.leaf.handle) cs with
  | .error e => throw e
  | .ok events =>
    match admitted : Admission.run c.replacement Admission.initial events with
    | .error e => throw e
    | .ok last =>
      return ⟨r.leaf, r.read, r.key, r.initial, r.style, r.listed, r.styled, r.assigned,
        chain.val, chain.property, events, LockedLog.events_ok (by rw [same] at traced; exact traced),
        last, admitted⟩

private def replayWith (c : LockedLog.Config) (styles : List Definition.Style) (x : Input)
    (changes : List Roll.Change) (headers : List LogEntry) (same : headers = x.headers)
    (pair : Bytes × Bytes) : Check (Replayed c styles x changes pair) := do
  let r ← register c styles pair
  let result ← replayRegistered c styles x changes headers same r.val
  return r.property ▸ result

def replay (c : LockedLog.Config) (styles : List Definition.Style) (x : Input)
    (changes : List Roll.Change) := replayWith c styles x changes x.headers rfl

private def every {α : Type} {β : α → Type} (check : (a : α) → Check (β a)) :
    (xs : List α) → Check (PLift (∀ a ∈ xs, Nonempty (β a)))
  | [] => .ok ⟨by simp⟩
  | a :: rest => do
    let checked ← check a
    let later ← every check rest
    return ⟨by
      intro b mem
      rcases List.mem_cons.mp mem with rfl | h
      · exact ⟨checked⟩
      · exact later.down b h⟩

def Input.knows (x : Input) (tag : Bytes) : Bool :=
  x.roll.any fun pair =>
    match Roll.readLeaf pair.1 with
    | .error _ => false
    | .ok leaf => leaf.handle.val == tag

/-- Decode once for the coverage check. A malformed leaf supplies no handle,
    even for an empty tag. Each account still checks its own leaf in full. -/
private def handles (x : Input) : List (Option Bytes) :=
  x.roll.map fun pair =>
    match Roll.readLeaf pair.1 with
    | .error _ => none
    | .ok leaf => some leaf.handle.val

private theorem knows_eq (x : Input) (tag : Bytes) :
    (handles x).any (fun t => t == some tag) = x.knows tag := by
  unfold handles Input.knows
  rw [List.any_map]
  congr 1
  funext pair
  simp only [Function.comp_apply]
  cases Roll.readLeaf pair.1 <;> simp

structure Complete (c : LockedLog.Config) (styles : List Definition.Style)
    (x : Input) (changes : List Roll.Change) : Prop where
  length : x.headers.length = x.ballots.length
  ballots : x.headers.all (fun e => x.knows (subject e)) = true
  replacements : changes.all (fun change => x.knows change.handle.val) = true
  accounts : ∀ p ∈ x.roll, Nonempty (Replayed c styles x changes p)

/-- Every ballot or verified replacement belongs to an actual replayed
    leaf. An unknown handle cannot disappear by filtering the roster. -/
theorem Complete.coverage {c : LockedLog.Config} {styles : List Definition.Style} {x : Input}
    {changes : List Roll.Change} (a : Complete c styles x changes) {tag : Bytes}
    (required : (∃ e ∈ x.headers, subject e = tag) ∨
        (∃ change ∈ changes, change.handle.val = tag)) :
    ∃ p ∈ x.roll, ∃ r : Replayed c styles x changes p, r.leaf.handle.val = tag := by
  have known : x.knows tag = true := by
    rcases required with ⟨e, mem, rfl⟩ | ⟨change, mem, rfl⟩
    · exact List.all_eq_true.mp a.ballots e mem
    · exact List.all_eq_true.mp a.replacements change mem
  obtain ⟨p, mem, found⟩ := List.any_eq_true.mp known
  obtain ⟨r⟩ := a.accounts p mem
  rw [r.read] at found
  exact ⟨p, mem, r, eq_of_beq found⟩

/-- An actual signature, credential and complete part check for this
    *entry*, under the policy and style of the active handle. -/
def Signed (c : LockedLog.Config) (leaf : Roll.Leaf) (e : LogEntry) : Prop :=
  ∃ current revision, ∃ item : LockedLog.Earlier,
    Nonempty (SignedBallot.Checked (LockedLog.earlierSnapshot c leaf current revision)
      c.policy work ⟨item.credential, e, item.header, item.parts⟩)

private theorem signed_of_trace {c : LockedLog.Config} {leaf : Roll.Leaf}
    {i : Nat} {current : Digest} {rows : List RollPrefix.Row} {headers : List LockedLog.Earlier}
    {changes : List Roll.Change} {es : List Admission.Event} {e : LogEntry}
    (trace : LockedLog.Trace c leaf work i current rows headers changes es)
    (mem : e ∈ LockedLog.publicHeaders (rows.map RollPrefix.Row.raw))
    (mine : subject e = leaf.handle.val) : Signed c leaf e := by
  induction trace with
  | nil => cases mem
  | ballot decoded bound _ _ checked _ ih =>
    have kind := (BallotHeader.bind_ok bound).2.1
    simp [LockedLog.publicHeaders, decoded, kind] at mem
    rcases mem with rfl | later
    · exact ⟨_, _, _, ⟨checked⟩⟩
    · exact ih (by simpa [LockedLog.publicHeaders] using later)
  | foreign decoded bound _ other _ _ ih =>
    have ok := BallotHeader.bind_ok bound
    simp [LockedLog.publicHeaders, decoded, ok.2.1] at mem
    rcases mem with rfl | later
    · simp [subject, ok.2.2.2.2.2.2.2, BallotHeader.publicFields] at mine
      exact False.elim (other (Subtype.ext mine))
    · exact ih (by simpa [LockedLog.publicHeaders] using later)
  | replace decoded kind _ _ ih =>
    exact ih (by simpa [LockedLog.publicHeaders, decoded, kind] using mem)
  | skip decoded kind _ ih =>
    exact ih (by simpa [LockedLog.publicHeaders, decoded, kind] using mem)

variable {c : LockedLog.Config} {styles : List Definition.Style} {x : Input}
  {changes : List Roll.Change}

/-- Every committed ballot receives a full check for its own handle. -/
theorem Complete.ballot_checked (a : Complete c styles x changes) {e : LogEntry}
    (mem : e ∈ x.headers) :
    ∃ p ∈ x.roll, ∃ r : Replayed c styles x changes p,
      Signed {c with style := r.style.ballot} r.leaf e := by
  obtain ⟨p, hp, r, owner⟩ := a.coverage (.inl ⟨e, mem, rfl⟩)
  exact ⟨p, hp, r, signed_of_trace r.trace mem owner.symm⟩

/-- Even a change with no subsequent ballot belongs to a checked chain. -/
theorem Complete.change_checked (a : Complete c styles x changes) {change : Roll.Change}
    (mem : change ∈ changes) :
    ∃ p ∈ x.roll, ∃ r : Replayed c styles x changes p, change ∈ selected changes r.leaf := by
  obtain ⟨p, hp, r, owner⟩ := a.coverage (.inr ⟨change, mem, rfl⟩)
  exact ⟨p, hp, r, List.mem_filter.mpr ⟨mem, beq_iff_eq.mpr (Subtype.ext owner.symm)⟩⟩

/-- Admission stage only. The top-level verifier supplies the signed
    changes and authenticates the roll, checkpoint and declaration. -/
def checkAccounts (c : LockedLog.Config) (styles : List Definition.Style)
    (x : Input) (changes : List Roll.Change) : Check (PLift (Complete c styles x changes)) := do
  require (fits x && (changes.take 257).length ≤ 256) "limits.exceeded"
  let headers := x.headers
  if length : headers.length = x.ballots.length then
    let roster := handles x
    if ballots : headers.all (fun e => roster.any (fun t => t == some (subject e))) = true then
      if replacements : changes.all (fun change =>
          roster.any (fun t => t == some change.handle.val)) = true then
        let all ← every (replayWith c styles x changes headers rfl) x.roll
        return ⟨length, by simpa only [roster, knows_eq] using ballots,
          by simpa only [roster, knows_eq] using replacements, all.down⟩
      else throw "amend.credential"
    else throw "ballot.handle"
  else throw (if headers.length > x.ballots.length then "row.missing" else "encoding.shape")

/-- Indexed membership is exactly the original raw-leaf ownership test. -/
theorem AccountIndex.knows_eq (idx : AccountIndex c styles x.roll) (tag : Bytes) :
    idx.table[tag]?.isSome = x.knows tag := by
  apply Bool.eq_iff_iff.mpr
  rw [Option.isSome_iff_exists, Input.knows]
  conv => rhs; rw [← idx.ordered, List.any_map, List.any_eq_true]
  constructor
  · rintro ⟨a, found⟩
    obtain ⟨r, mem, eq, _⟩ := (idx.lookup _ _).mp found
    exact ⟨r, mem, by simp [r.read, eq]⟩
  · rintro ⟨r, mem, known⟩
    simp [r.read] at known
    exact ⟨r.start, (idx.lookup _ _).mpr ⟨r, mem, known, rfl⟩⟩

/-- Validate every registration before routing evidence to its owner.
    The index replaces repeated ownership searches. The per-leaf scan
    still supplies the complete trace until single-pass replay is proved.
    As in checkAccounts, this stage assumes a separately authenticated roll. -/
def indexedAccounts (c : LockedLog.Config) (styles : List Definition.Style)
    (x : Input) (changes : List Roll.Change) :
    Check { _idx : AccountIndex c styles x.roll // Complete c styles x changes } := do
  require (fits x && (changes.take 257).length ≤ 256) "limits.exceeded"
  let headers := x.headers
  if length : headers.length = x.ballots.length then
    let idx ← AccountIndex.build c styles x.roll
    if ballots : headers.all (fun e => idx.table[subject e]?.isSome) = true then
      if replacements : changes.all (fun change => idx.table[change.handle.val]?.isSome) = true then
        let all ← every (replayRegistered c styles x changes headers rfl) idx.roster
        return ⟨idx, length, by simpa only [idx.knows_eq] using ballots,
          by simpa only [idx.knows_eq] using replacements, by
            intro p hp
            rw [← idx.ordered] at hp
            obtain ⟨r, mem, rfl⟩ := List.mem_map.mp hp
            exact all.down r mem⟩
      else throw "amend.credential"
    else throw "ballot.handle"
  else throw (if headers.length > x.ballots.length then "row.missing" else "encoding.shape")

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}

def inputs (x : Input) (expected : Digest) (result : Ceremony.Result) : Definition.Inputs :=
  ⟨ContestProof.digest x.rollHead, result.digest, result.keys, result.entries, expected⟩

structure Checked (d : Definition.Checked caps mode pin raw) (expected : Digest) (x : Input) where
  roster : Roll.Audited d.election.units (ContestProof.digest x.rollHead) x.rollHead
    (x.roll.map Prod.fst)
  bounded : roster.head.size.toNat ≤ d.election.policy.limits.roll
  result : Ceremony.Result
  replayed : Ceremony.replay d ⟨256,256⟩ x.rows x.ceremonyBodies = .ok result
  seed : Definition.Style
  view : LockedLog.Checked (d.config (inputs x expected result) seed) x.rows x.note x.lock
  initialIndex : AccountIndex (d.config (inputs x expected result) seed) d.election.styles x.roll
  complete : Complete (d.config (inputs x expected result) seed) d.election.styles x
    view.witnessed.changes

def verify (d : Definition.Checked caps mode pin raw) (expected : Digest) (x : Input) :
    Check (Checked d expected x) := do
  require (fits x) "limits.exceeded"
  let roster ← Roll.audit d.election.units (ContestProof.digest x.rollHead) x.rollHead
    (x.roll.map Prod.fst)
  if bounded : roster.head.size.toNat ≤ d.election.policy.limits.roll then
    match replayed : Ceremony.replay d ⟨256,256⟩ x.rows x.ceremonyBodies with
    | .error code => throw code
    | .ok result =>
      let n := d.election.authorities.guardians.length
      require (result.keys.count.toNat == n && result.entries.length == n * (n + 1))
        "ceremony.incomplete"
      -- The shared prefix needs no ballot style. Each leaf selects its
      -- own from the same pinned definition before any ballot check.
      let seed :: _ := d.election.styles | throw "definition.invalid"
      let c := d.config (inputs x expected result) seed
      let view ← LockedLog.authenticate c x.rows x.note x.lock
      let complete ← indexedAccounts c d.election.styles x view.witnessed.changes
      return ⟨roster, bounded, result, replayed, seed, view, complete.val, complete.property⟩
  else throw "limits.exceeded"

/-- In a successful audit the complete index in roll order commits to
    exactly the root of the roll head authenticated by the election lock. -/
theorem Checked.index_root {d : Definition.Checked caps mode pin raw} {expected : Digest}
    {x : Input} (v : Checked d expected x) :
    Log.mth (v.initialIndex.roster.map (fun r => r.pair.1)) = v.roster.head.root.val := by
  have ordered := congrArg (List.map Prod.fst) v.initialIndex.ordered
  rw [List.map_map] at ordered
  exact (congrArg Log.mth ordered).trans v.roster.root

theorem Checked.pins {d : Definition.Checked caps mode pin raw} {expected : Digest} {x : Input}
    (v : Checked d expected x) :
    sha raw = v.view.locked.body.definitionDigest.val ∧
    sha x.rollHead = v.view.locked.body.rollHeadDigest.val ∧
    ElectionContext.election pin (ContestProof.digest x.rollHead)
      v.result.digest v.result.keys = expected := by
  refine ⟨?_, ?_, v.view.locked.election.1⟩
  · rw [d.pinned, v.view.locked.definition]
    rfl
  · rw [v.view.locked.roll]
    rfl

end SafeVote.Format2.Audit
