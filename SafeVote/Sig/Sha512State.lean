import SafeVote.Sig.Sha512

/-! FIPS 180-4 §6.4 uses eight 64-bit words. The two machine functions
name the local loops in the executable so we can reason about them separately. -/
namespace SafeVote.Sig.Sha512Spec
open Sha512

structure State where
  a : BitVec 64
  b : BitVec 64
  c : BitVec 64
  d : BitVec 64
  e : BitVec 64
  f : BitVec 64
  g : BitVec 64
  h : BitVec 64
  deriving DecidableEq

def view (v : Sha512.Words) : State :=
  ⟨v.a.toBitVec, v.b.toBitVec, v.c.toBitVec, v.d.toBitVec,
   v.e.toBitVec, v.f.toBitVec, v.g.toBitVec, v.h.toBitVec⟩

def machineSchedule (P : ByteArray) (i : Nat) : Array UInt64 := Id.run do
  let mut W : Array UInt64 := Array.emptyWithCapacity 80
  for t in [0:16] do
    W := W.push (word P (128 * i + 8 * t))
  for t in [16:80] do
    W := W.push (σ1 W[t - 2]! + W[t - 7]! + σ0 W[t - 15]! + W[t - 16]!)
  return W

def machineBlock (P : ByteArray) (H : Words) (i : Nat) : Words := Id.run do
  let W := machineSchedule P i
  let mut v := H
  -- 3. For t = 0 to 79.
  for t in [0:80] do
    let T1 := v.h + «Σ1» v.e + Ch v.e v.f v.g + K[t]! + W[t]!
    let T2 := «Σ0» v.a + Maj v.a v.b v.c
    v := ⟨T1 + T2, v.a, v.b, v.c, v.d + T1, v.e, v.f, v.g⟩
  -- 4. Compute the intermediate hash value.
  return ⟨v.a + H.a, v.b + H.b, v.c + H.c, v.d + H.d, v.e + H.e, v.f + H.f, v.g + H.g, v.h + H.h⟩

end SafeVote.Sig.Sha512Spec
