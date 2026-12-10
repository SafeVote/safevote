import SafeVote.Format2.Roll
import SafeVote.Format2.SignedBallot
import SafeVote.Log.Sound
import Std.Data.TreeSet

/-! # The locked roll (§5.1)

A personal path proves membership at one index. A separate full scan checks
ordering and global uniqueness. Neither authenticates the election lock or
observes subsequent credential replacements. -/

namespace SafeVote.Format2.Roll
open Profile Cbor

structure Path where
  headBody : Bytes
  leafBody : Bytes
  index : UInt64
  siblings : List Bytes

def covers (r : Range) (i : UInt64) (unitId : Token) : Bool :=
  r.unitId == unitId && r.start ≤ i && i.toNat < r.start.toNat + r.count.toNat

structure Member (units : List Token) (pin : Digest) (p : Path) where
  head : Head
  leaf : Leaf
  pinned : readHead units pin p.headBody = .ok head
  decoded : readLeaf p.leafBody = .ok leaf
  ranged : head.ranges.any (fun r => covers r p.index leaf.unitId) = true
  included : Log.verifyInclusion p.index.toNat head.size.toNat (Log.leafHash p.leafBody)
    p.siblings head.root.val = true

def checkPath (units : List Token) (pin : Digest) (p : Path) :
    Check (Member units pin p) := do
  match pinned : readHead units pin p.headBody with
  | .error e => throw e
  | .ok head =>
    match decoded : readLeaf p.leafBody with
    | .error e => throw e
    | .ok leaf =>
      require (p.siblings.length ≤ 64) "roll.root"
      if ranged : head.ranges.any (fun r => covers r p.index leaf.unitId) = true then
        if included : Log.verifyInclusion p.index.toNat head.size.toNat
            (Log.leafHash p.leafBody) p.siblings head.root.val = true then
          return ⟨head, leaf, pinned, decoded, ranged, included⟩
        else throw "roll.root"
      else throw "roll.range"

/-- Read one body per index. Never expand an untrusted count into a list.
    All handles have equal width, so big-endian numeric order is byte order.
    The previous handle resets between units. The set of seen handles does not. -/
private def scan (head : Head) (bodies : List Bytes) : Check Unit := do
  let mut seen : Std.TreeSet Nat := ∅
  let mut rest := bodies
  for r in head.ranges do
    let mut prev : Option Nat := none
    for _ in [:r.count.toNat] do
      let body :: tail := rest | throw "roll.root"
      rest := tail
      let leaf ← readLeaf body
      require (leaf.unitId == r.unitId) "roll.range"
      let h := num leaf.handle.val
      if let some earlier := prev then require (earlier < h) "roll.order"
      require (!seen.contains h) "roll.order"
      seen := seen.insert h
      prev := some h
  require rest.isEmpty "roll.root"

structure Audited (units : List Token) (pin : Digest) (raw : Bytes) (bodies : List Bytes) where
  head : Head
  pinned : readHead units pin raw = .ok head
  count : bodies.length = head.size.toNat
  ordered : scan head bodies = .ok ()
  root : Log.mth bodies = head.root.val

/-- Structural audit only. Credential blobs and the authority roster are
    separate inputs to the credential verifier. -/
def audit (units : List Token) (pin : Digest) (raw : Bytes) (bodies : List Bytes) :
    Check (Audited units pin raw bodies) := do
  match pinned : readHead units pin raw with
  | .error e => throw e
  | .ok head =>
    if count : bodies.length = head.size.toNat then
      match ordered : scan head bodies with
      | .error e => throw e
      | .ok () =>
        if root : Log.mth bodies = head.root.val then
          return ⟨head, pinned, count, ordered, root⟩
        else throw "roll.root"
    else throw "roll.root"

variable {units : List Token} {pin : Digest} {p : Path}

/-- A personal proof against the same pinned head as a successful audit
    identifies the exact bytes at that position, or exhibits a SHA collision. -/
theorem Member.at_index (m : Member units pin p) {bodies : List Bytes}
    (a : Audited units pin p.headBody bodies) :
    bodies[p.index.toNat]? = some p.leafBody ∨
      Log.CollideIn (Log.mthInputs bodies) (Log.leafInput p.leafBody ::
        Log.inclusionInputs p.index.toNat m.head.size.toNat (Log.leafHash p.leafBody) p.siblings) := by
  have same : a.head = m.head := Except.ok.inj (a.pinned.symm.trans m.pinned)
  exact Log.inclusion_entry m.included bodies (same ▸ a.count) (same ▸ a.root)

end SafeVote.Format2.Roll
