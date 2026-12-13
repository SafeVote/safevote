import SafeVote.Reconcile.ChannelRule

/-! Outer ElGamal encryptions keep all four group coordinates of a two-column
ballot private while the channel rule selects contributions. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile

def «seal» (key nonce message : Nat) : Cipher :=
  ⟨power g nonce, mul (power key nonce) message⟩

def coordinates (row : List Cipher) : List Nat :=
  row.flatMap fun ct => [ct.a, ct.b]

/-- Seal seven source rows in order. Each of their four group coordinates
receives its own fresh nonce. The caller supplies randomness for this election. -/
def sealRows (key : Nat) (rows : List (List Cipher)) (coins : List Nat) :
    Except String (List (List Cipher)) := do
  require (rows.length == 7 && rows.all (fun row => row.length == 2)) "invalid-vector"
  require (key != 1 && member key && rows.all (fun row => (coordinates row).all member))
    "private.group"
  require (coins.length == 28 && coins.all (fun r => 0 < r && r < q) && coins.Nodup)
    "private.nonce"
  return rows.zipIdx.map fun (row, i) =>
    ((coins.drop (4*i)).take 4).zipWith («seal» key) (coordinates row)

/-- Apply the same candidate channel policy and source ordering to the two
coordinates of each inner column. Sparse candidates use the first five rows. -/
def aggregate (rotation : Nat) (sparse rejected : Bool) (sealedRows : List (List Cipher)) :
    Except String (List Cipher) := do
  require (sealedRows.length == 7 && sealedRows.all (fun row => row.length == 4)) "invalid-vector"
  let active := sealedRows.take (expectedCount sparse)
  let first ← product rotation sparse rejected (active.map (·.take 2))
  let second ← product rotation sparse rejected (active.map (·.drop 2))
  return first ++ second

/-- Recover a coordinate in a private test using the outer key's exponent. -/
def openCoordinate (secret : Nat) (ct : Cipher) : Nat :=
  mul (power (power ct.a secret) (q-1)) ct.b

end SafeVote.Reconcile.ChannelProof
