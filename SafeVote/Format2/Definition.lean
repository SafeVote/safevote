import SafeVote.Format2.Authorities
import SafeVote.Format2.DefinitionRules

/-! # From pinned definition bytes to a pre-close ballot check

This first profile supports a version-one definition and version-one rows.
A host pins both the expected mode and the election code independently.
Ceremony results and eligibility still need external authentication. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

structure Election where
  units : List Token
  contests : List Contest
  styles : List Style
  authorities : Authorities.Block
  policy : Policy
  rules : Value

private def summaries (mode : Mode) (start stop : UInt64) (a : Authorities.Block)
    (p : Policy) (contests : List Contest) : Value :=
  .array ([rule "suite" [.text SuiteSpec.int4096.id.val], rule "mode" [.text mode.label],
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

def parse (caps : Caps) (mode : Mode) : Value → Check Election
  | .array [.text "sv2", suite, .text declared, .array [.uint 1, .array []], metadataValue,
      .array units, .array [], .array candidates, .array contests, .array styles,
      authorities, settings, ext] => do
    let sid ← token suite
    require (SuiteSpec.registered sid).isSome "suite.unknown"
    require (sid == SuiteSpec.int4096.id) "class.unsupported"
    require (declared == mode.label) "definition.invalid"
    require (!units.isEmpty && !contests.isEmpty && !styles.isEmpty) "definition.invalid"
    external ext
    let (start, stop) ← metadata metadataValue
    let p ← policy caps stop settings
    require (contests.length ≤ p.limits.contests) "limits.exceeded"
    -- Bound the full style × contest scan and the Nodup decision per style.
    require (contests.length ≤ 1024 && styles.length * contests.length ≤ 65536) "limits.exceeded"
    let (us, unitIds) ← entities 5 units
    let (_, candidateIds) ← entities 4 candidates
    let cs ← contests.mapM (contest p.limits unitIds candidateIds)
    let _ ← uniqueIds (cs.map fun c => c.shape.id)
    let lookup := cs.foldl (fun (m : Std.TreeMap String Contest) c =>
      m.insert c.shape.id.val c) ∅
    let ss ← styles.mapM (style p.limits unitIds cs lookup)
    let _ ← uniqueIds (ss.map fun s => s.ballot.id)
    require (rosterFits authorities) "limits.exceeded"
    let a ← Authorities.parse authorities
    return ⟨us, cs, ss, a, p, summaries mode start stop a p cs⟩
  | _ => throw "class.unsupported"

structure Checked (caps : Caps) (mode : Mode) (pin : Digest) (raw : Bytes) where
  value : Value
  election : Election
  pinned : sha raw = pin.val
  bounded : raw.size ≤ Authorities.maxBytes
  canonical : raw = Cbor.encode value
  parsed : parse caps mode value = .ok election

def read (caps : Caps) (mode : Mode) (pin : Digest) (raw : Bytes) :
    Check (Checked caps mode pin raw) := do
  require (raw.size ≤ Authorities.maxBytes) "row.oversize"
  if pinned : sha raw = pin.val then
    require (withinNodes raw 262144 1 0) "limits.exceeded"
    match decoded : Cbor.decode ⟨16, Authorities.maxBytes⟩ raw with
    | .error e => throw e.code
    | .ok value =>
      match parsed : parse caps mode value with
      | .error e => throw e
      | .ok election => return ⟨value, election, pinned, (Cbor.decode_ok decoded).2.2, (Cbor.decode_ok decoded).1, parsed⟩
  else throw "row.body-digest"

variable {caps : Caps} {mode : Mode} {pin : Digest} {raw : Bytes}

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
