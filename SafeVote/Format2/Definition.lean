import SafeVote.Format2.Authorities
import SafeVote.Format2.DefinitionRules

/-! # From pinned definition bytes to a pre-close ballot check

The pre-lock definition number is independent of the version-one row schema.
A host pins both the expected mode and the election code independently.
Ceremony results and eligibility still need external authentication. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

structure Election where
  title : String
  units : List Token
  contests : List Contest
  styles : List Style
  authorities : Authorities.Block
  policy : Policy
  rules : Value

private def summaries (suite : Nonce.Suite) (mode : Mode) (start stop : UInt64) (a : Authorities.Block)
    (p : Policy) (contests : List Contest) : Value :=
  .array ([rule "suite" [.text suite.spec.id.val], rule "mode" [.text mode.label],
    rule "voting" [.uint start, .uint stop],
    rule "guardians" [.uint a.threshold, .uint a.guardians.length.toUInt64],
    rule "witnesses" [.uint a.witnessThreshold, .uint a.witnesses.length.toUInt64],
    rule "canvass" [.uint a.canvassThreshold, .uint a.canvass.length.toUInt64]] ++
    p.rules ++ contests.map Contest.summary)

/-- Bound the complete roster before validating its curve points. Leave
    one note line for intake. A 64-member ceremony has 4,160 public rows.
    These are local resource limits, independent of the protocol registry. -/
def rosterFits : Value → Bool
  | .array [_, _, _, .array [.array ws, _], _, .array [_, .array gs]] =>
    ws.length < Log.maxSignatures && gs.length ≤ 64
  | _ => true -- malformed shapes fail in Authorities.parse

/-- Read the §4.8 link from the whole definition. Draft history uses the
    same link grammar, without running the election's policy checks. -/
def version : Value → Check (UInt64 × Option Digest)
  | .array [.text "sv2", _, _, link, _, _, _, _, _, _, _, _, _] =>
    match link with
    | .array [.uint n, .array []] =>
      if n = 1 then .ok (n, none) else .error "definition.invalid"
    | .array [.uint n, .array [.bytes previous]] =>
      if size : previous.size = 32 then
        if n > 1 then .ok (n, some ⟨previous, size⟩) else .error "definition.invalid"
      else .error "encoding.shape"
    | _ => .error "encoding.shape"
  | _ => .error "class.unsupported"

theorem version_ok {value : Value} {n : UInt64} {previous : Option Digest}
    (ok : version value = .ok (n, previous)) :
    0 < n.toNat ∧ (previous = none ↔ n.toNat = 1) := by
  unfold version at ok
  split at ok
  · split at ok
    · split at ok
      · cases ok
        subst_vars
        decide
      · cases ok
    · split at ok
      · split at ok
        · cases ok
          simp only [reduceCtorEq, false_iff]
          have lt : 1 < n.toNat := UInt64.lt_iff_toNat_lt.mp (by assumption : (1 : UInt64) < n)
          omega
        · cases ok
      · cases ok
    · cases ok
  · cases ok

private def parseFields (selected : Nonce.Suite) (caps : Caps) (mode : Mode) : Value → Check Election
  | .array [.text "sv2", suite, .text declared, _, metadataValue,
      .array units, .array [], .array candidates, .array contests, .array styles,
      authorities, settings, ext] => do
    let sid ← token suite
    require (SuiteSpec.registered sid).isSome "suite.unknown"
    require (sid == selected.spec.id) "class.unsupported"
    require (declared == mode.label) "definition.invalid"
    require (!units.isEmpty && !contests.isEmpty && !styles.isEmpty) "definition.invalid"
    external ext
    let (start, stop, label) ← metadata metadataValue
    let p ← policy caps stop settings (mode.label == "test" && WebAuthnPolicy.testReference ext) mode selected
    require (contests.length ≤ p.limits.contests) "limits.exceeded"
    -- Bound the full style × contest scan and the Nodup decision per style.
    require (contests.length ≤ 1024 && styles.length * contests.length ≤ 65536) "limits.exceeded"
    let (us, unitIds) ← entities 5 units
    let (_, candidateIds) ← entities 4 candidates
    let readContest := match selected with
      | .int4096 => fun v => contest p.limits unitIds candidateIds v p.openWriteIns p.registeredWriteIns
      | .p384 => fun v => curveContest p.limits unitIds candidateIds v p.openWriteIns p.registeredWriteIns
    let cs ← contests.mapM readContest
    let _ ← uniqueIds (cs.map fun c => c.shape.id)
    let lookup := cs.foldl (fun (m : Std.TreeMap String Contest) c =>
      m.insert c.shape.id.val c) ∅
    let ss ← styles.mapM (style p.limits unitIds cs lookup)
    let _ ← uniqueIds (ss.map fun s => s.ballot.id)
    require (rosterFits authorities) "limits.exceeded"
    let a ← Authorities.parse authorities
    return ⟨label, us, cs, ss, a, p, summaries selected mode start stop a p cs⟩
  | _ => throw "class.unsupported"

def parse (caps : Caps) (mode : Mode) (value : Value) (suite := Nonce.Suite.int4096) : Check Election := do
  let _ ← version value
  parseFields suite caps mode value

structure Checked (caps : Caps) (mode : Mode) (pin : Digest) (raw : Bytes) (suite := Nonce.Suite.int4096) where
  value : Value
  election : Election
  pinned : sha raw = pin.val
  bounded : raw.size ≤ Authorities.maxBytes
  canonical : raw = Cbor.encode value
  parsed : parse caps mode value suite = .ok election

private def readFor (suite : Nonce.Suite) (caps : Caps) (mode : Mode) (pin : Digest) (raw : Bytes) :
    Check (Checked caps mode pin raw suite) := do
  require (raw.size ≤ Authorities.maxBytes) "row.oversize"
  if pinned : sha raw = pin.val then
    require (withinNodes raw 262144 1 0) "limits.exceeded"
    match decoded : Cbor.decode ⟨16, Authorities.maxBytes⟩ raw with
    | .error e => throw e.code
    | .ok value =>
      match parsed : parse caps mode value suite with
      | .error e => throw e
      | .ok election => return ⟨value, election, pinned, (Cbor.decode_ok decoded).2.2, (Cbor.decode_ok decoded).1, parsed⟩
  else throw "row.body-digest"

def read := readFor .int4096

/-- A definition-only result. Integer election admission requires the distinct
    integer index of Checked. The local text allowance bounds an unused
    policy maximum; the curve contest reader rejects every text slot. -/
def curveDraftCaps : Caps := {profileCaps with writeInBytes := openPreviewCaps.writeInBytes}
abbrev CurveDraft (pin : Digest) (raw : Bytes) := Checked curveDraftCaps .test pin raw .p384

def readCurveDraft (pin : Digest) (raw : Bytes) : Check (CurveDraft pin raw) :=
  readFor .p384 curveDraftCaps .test pin raw

variable {caps : Caps} {mode : Mode} {pin : Digest} {raw : Bytes}

theorem Checked.versioned (d : Checked caps mode pin raw) :
    ∃ n previous, version d.value = .ok (n, previous) := by
  cases link : version d.value with
  | error =>
    have h := d.parsed
    simp [parse, link, Bind.bind, Except.bind] at h
  | ok result => exact ⟨result.1, result.2, rfl⟩

/-- Identical pinned bytes and verifier settings cannot produce two rule lists. -/
theorem Checked.deterministic (x y : Checked caps mode pin raw) :
    x.election = y.election := by
  have eq := x.canonical.symm.trans y.canonical
  have small : (Cbor.encode x.value).size < 2^64 := by
    rw [← x.canonical]
    exact Nat.lt_of_le_of_lt x.bounded (by decide)
  have same := Cbor.encode_injective small eq
  have h := x.parsed
  rw [same, y.parsed] at h
  exact (Except.ok.inj h).symm

structure Inputs where
  rollHead : Digest
  ceremonyHash : Digest
  keys : ElectionContext.Keys
  ceremony : List Bytes
  expected : Digest

def Checked.config (d : Checked caps mode pin raw) (i : Inputs) (s : Style) : LockedLog.Config :=
  let a := d.election.authorities
  ⟨⟨pin, i.rollHead, i.ceremonyHash, i.keys, [], by decide⟩, i.ceremony, i.expected, 1,
    d.election.units, s.ballot, ⟨d.election.policy.allowed, a.authorities⟩,
    d.election.policy.replacement, a.trust, a.recordKeys, a.rowKeys⟩

structure Verified (d : Checked caps mode pin raw) (i : Inputs) (rows : List RollPrefix.Row)
    (note lock : Bytes) (pos : LockedLog.Position) (earlier : List LockedLog.Earlier)
    (path : Roll.Path) (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) where
  selected : Style
  listed : selected ∈ d.election.styles
  roster : i.keys.count.toNat = d.election.authorities.guardians.length
  view : LockedLog.Checked (d.config i selected) rows note lock
  ballot : LockedLog.Verified view pos earlier path budget e
  assigned : selected.units.contains ballot.member.leaf.unitId.val = true
  bounded : ballot.member.head.size.toNat ≤ d.election.policy.limits.roll

/-- The exact canonical definition from which we read the rules hashes to
    the digest signed at lock, and H_K agrees with the independent pin. -/
theorem Verified.locked {d : Checked caps mode pin raw} {i : Inputs}
    {rows : List RollPrefix.Row} {note lock : Bytes} {pos : LockedLog.Position}
    {earlier : List LockedLog.Earlier} {path : Roll.Path} {budget : ContestRandomness.Budget}
    {e : SignedBallot.Evidence} (v : Verified d i rows note lock pos earlier path budget e) :
    sha (Cbor.encode d.value) = v.view.locked.body.definitionDigest.val ∧
    ElectionContext.election pin i.rollHead i.ceremonyHash i.keys = i.expected := by
  rw [← d.canonical, d.pinned, v.view.locked.definition]
  exact ⟨rfl, v.view.locked.election.1⟩

def Checked.verify (d : Checked caps mode pin raw) (i : Inputs) (rows : List RollPrefix.Row)
    (note lock : Bytes) (pos : LockedLog.Position) (earlier : List LockedLog.Earlier)
    (path : Roll.Path) (budget : ContestRandomness.Budget) (e : SignedBallot.Evidence) :
    Check (Verified d i rows note lock pos earlier path budget e) := do
  if roster : i.keys.count.toNat = d.election.authorities.guardians.length then
    let n := i.keys.count.toNat
    require (i.ceremony.length == n * (n + 1)) "ceremony.incomplete"
    let leaf ← Roll.readLeaf path.leafBody
    match found : d.election.styles.find? (fun s => s.ballot.id == leaf.styleId) with
    | none => throw "ballot.style"
    | some s =>
      require (s.units.contains leaf.unitId.val) "ballot.style"
      let head ← Roll.readHead d.election.units i.rollHead path.headBody
      require (head.size.toNat ≤ d.election.policy.limits.roll) "limits.exceeded"
      let view ← LockedLog.authenticate (d.config i s) rows note lock
      let ballot ← view.verify pos earlier path budget e
      if assigned : s.units.contains ballot.member.leaf.unitId.val = true then
        if bounded : ballot.member.head.size.toNat ≤ d.election.policy.limits.roll then
          return ⟨s, List.mem_of_find?_eq_some found, roster, view, ballot, assigned, bounded⟩
        else throw "limits.exceeded"
      else throw "ballot.style"
  else throw "ceremony.incomplete"

end SafeVote.Format2.Definition
