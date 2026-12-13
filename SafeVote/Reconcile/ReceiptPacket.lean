import SafeVote.Reconcile.ReceiptCodec
import SafeVote.Reconcile.ReceiptBase
import SafeVote.Reconcile.ReceiptCheckpoints
import SafeVote.Reconcile.ReceiptSum

/-! Public receipt experiment for three admissions in one two-person election.
The private fixture fixes the marks to Yes, Yes, No. Both original admissions
precede the replacement. A public void rule can exclude the whole contest. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile
open Schnorr (Scalar Coins Secrets Pair)

structure Masks where
  a : Scalar
  yesA : Scalar
  b : Scalar
  yesB : Scalar
  last : Scalar
  yesLast : Scalar
  record : Scalar
  bit : Scalar

/-- Digest fields commit to the actual signed admissions and complete
    private record. The separate bit commits to which credential recurred. -/
def publish (a b last record : Nat) (returnsB : Bool) (r : Masks) : Table :=
  ⟨commit base a r.a.val, commit base 1 r.yesA.val,
   commit base b r.b.val, commit base 1 r.yesB.val,
   commit base last r.last.val, commit base 0 r.yesLast.val,
   commit base record r.record.val, commit base returnsB.toNat r.bit.val⟩

/-- The first component opens the repeat bit to the branch. The second
    removes the declared one Yes from the surviving pair. A void canvass
    takes the empty product and declares zero for both options. -/
def statement (t : Table) (voided returnsB : Bool) : Pair :=
  (if returnsB then removeOne base t.bit else t.bit,
   if voided then 1 else removeOne base (mul (if returnsB then t.yesA else t.yesB) t.yesLast))

def opening (r : Masks) (voided returnsB : Bool) : Secrets :=
  (r.bit, if voided then ⟨0,q_pos⟩ else addMask (if returnsB then r.yesA else r.yesB) r.yesLast)

theorem statement_publish (a b last record : Nat) (returnsB voided : Bool) (r : Masks) :
    statement (publish a b last record returnsB r) voided returnsB =
      Schnorr.publicValues (opening r voided returnsB) := by
  cases returnsB <;> cases voided <;>
    simp only [statement, publish, opening, Schnorr.publicValues, Bool.toNat, Bool.cond_true, Bool.cond_false, ↓reduceIte,
      Bool.false_eq_true, commit_zero, remove_commit base_valid.1, power_zero]
  all_goals rw [← commit_zero base r.yesLast, remove_sum base_valid.1]

def context (pin code : Bytes) (t : Table) (voided : Bool) : Bytes :=
  pin ++ code ++ tableBytes t voided

def issue (pin code : Bytes) (voided returnsB : Bool) (t : Table) (x : Secrets)
    (coins : Coins) : Check Bytes := do
  let ctx := context pin code t voided
  let left := statement t voided false
  let right := statement t voided true
  let proof ← if returnsB then Schnorr.proveRight ctx left right x coins
    else Schnorr.proveLeft ctx left right x coins
  return tableBytes t voided ++ proofBytes proof

def produce (pin code : Bytes) (a b last record : Nat) (voided returnsB : Bool)
    (r : Masks) (coins : Coins) : Check Bytes :=
  issue pin code voided returnsB (publish a b last record returnsB r) (opening r voided returnsB) coins

def prepare (pin code : Bytes) (digests : List Bytes) (record : Bytes)
    (returning : Nat) (voided : Bool) (draws : List Nat) : Check Bytes := do
  require (pin.size == 32 && code.size == 32 && record.size == 32 &&
    digests.all (·.size == 32) && returning < 2) "private.encoding"
  let [a,b,last] := digests | throw "private.encoding"
  let values ← draws.mapM fun n =>
    if h : n < q then pure (⟨n,h⟩ : Scalar) else throw "private.encoding"
  let [ra,ya,rb,yb,rl,yl,rr,bit,u,v,c,z,w] := values | throw "private.encoding"
  let packet ← produce pin code (num a) (num b) (num last) (num record) voided (returning == 1)
    ⟨ra,ya,rb,yb,rl,yl,rr,bit⟩ ⟨(u,v),c,(z,w)⟩
  return packet ++ tracker pin code packet ++ join (messages pin code packet)

/-- The receipt establishes inclusion of the first encrypted presentation.
    The observer learns the common canvass result, never a row verdict. -/
def check (pin code packet : Bytes) (keys signatures : List Bytes)
    (receipt : Option Bytes) : Check Bool := do
  require (pin.size == 32 && code.size == 32 && packet.size == 4292) "private.encoding"
  checkSignatures keys signatures (messages pin code packet)
  let (t,voided,proof) ← parse packet
  require (Schnorr.verify (context pin code t voided)
    (statement t voided false) (statement t voided true) proof) "private.proof"
  if let some requested := receipt then
    require (requested == tracker pin code packet) "private.receipt"
  return voided

end SafeVote.Reconcile.ReceiptPrivacy
