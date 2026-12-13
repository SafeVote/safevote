import SafeVote.Format2.Readiness

/-! # Integer readiness base (§§1.6, 3.6, 9.5)

Expand a domain-separated digest into seventeen independent hash blocks.
Bound the number of attempts so a verifier can refuse expensive inputs.
The integer zero is outside the group and is never returned. -/
namespace SafeVote.Format2.ReadyBase
open Profile Cbor

def seed (code : Digest) : Digest :=
  ⟨sha ("sv2/ready-base".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val])),
    Log.sha_size _⟩

def candidate (d : Digest) (n : UInt64) : Nat :=
  let blocks := (List.range 17).map fun i =>
    sha ("sv2/h2g".toUTF8.push 0 ++ Cbor.encode
      (.array [.bytes d.val, .uint n, .uint i.toUInt64]))
  power (num (join blocks) % p) ((p - 1) / q)

/-- Try counters 0 through 15. Only the identity permits another attempt. -/
@[specialize] def hashToGroupUsing (test : Nat → Bool) (_ : test = member) (d : Digest) : Check Nat := do
  for n in [:16] do
    let base := candidate d n.toUInt64
    if base != 1 then
      require (test base) "suite.element"
      return base
  throw "limits.exceeded"

def hashToGroup (d : Digest) : Check Nat := hashToGroupUsing member rfl d

def derive (code : Digest) : Check Nat := hashToGroup (seed code)

structure Checked (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (factor c v : Bytes) where
  base : Nat
  derived : derive code = .ok base
  proof : Readiness.Checked code keys index (point base) factor c v

/-- A quorum reuses one derivation for the same election code. -/
def verifyAt (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (factor c v : Bytes) (base : Nat) (derived : derive code = .ok base) :
    Check (Checked code keys index factor c v) := do
  let proof ← Readiness.verify code keys index (point base) factor c v
  return ⟨base, derived, proof⟩

/-- The verification path chooses the base from the election code. -/
def verify (code : Digest) (keys : ElectionContext.Keys) (index : UInt64)
    (factor c v : Bytes) : Check (Checked code keys index factor c v) := do
  match result : derive code with
  | .error reason => throw reason
  | .ok base => verifyAt code keys index factor c v base result

end SafeVote.Format2.ReadyBase
