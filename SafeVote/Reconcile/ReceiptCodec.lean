import SafeVote.Reconcile.ReceiptSchnorr

/-! Fixed-width public packet for the bounded receipt privacy experiment.
All fields use big-endian integers. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

structure Table where
  a : Nat
  yesA : Nat
  b : Nat
  yesB : Nat
  last : Nat
  yesLast : Nat
  record : Nat
  bit : Nat
  deriving DecidableEq

private def Table.points (t : Table) : List Nat :=
  [t.a, t.yesA, t.b, t.yesB, t.last, t.yesLast, t.record, t.bit]

def tableBytes (t : Table) (voided : Bool) : Bytes :=
  join (t.points.map point) ++ word (if voided then 1 else 0)

def proofBytes (p : Schnorr.Proof) : Bytes :=
  let ((cA, xA, yA), (cB, xB, yB)) := p
  join ([cA, xA, yA, cB, xB, yB].map fun s => scalar s.val)

private def natAt (packet : Bytes) (offset width : Nat) : Nat :=
  num (packet.extract offset (offset + width))

private def readScalar (packet : Bytes) (i : Nat) : Check Schnorr.Scalar :=
  let n := natAt packet (8*512 + 4 + i*32) 32
  if h : n < q then .ok ⟨n,h⟩ else .error "private.encoding"

def parse (packet : Bytes) : Check (Table × Bool × Schnorr.Proof) := do
  require (packet.size == 8*512 + 4 + 6*32) "private.encoding"
  let flag := natAt packet (8*512) 4
  require (flag ≤ 1) "private.encoding"
  let proof : Schnorr.Proof :=
    ((← readScalar packet 0, ← readScalar packet 1, ← readScalar packet 2),
     (← readScalar packet 3, ← readScalar packet 4, ← readScalar packet 5))
  let elt := fun i => natAt packet (i*512) 512
  let table : Table := ⟨elt 0, elt 1, elt 2, elt 3, elt 4, elt 5, elt 6, elt 7⟩
  require (table.points.all member) "private.group"
  return (table, flag == 1, proof)

end SafeVote.Reconcile.ReceiptPrivacy
