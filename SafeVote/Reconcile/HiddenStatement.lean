import SafeVote.Reconcile.HiddenSchedule
import SafeVote.Reconcile.HiddenTypes
import SafeVote.Profile.Int4096

/-! Public, deterministic derivation of every alternative. The signed
assignment is a lifted encryption of one index in the fixed schedule.
The same branch must explain that index and both encrypted totals. -/
namespace SafeVote.Reconcile.Hidden
open Profile

def quotient (out input : Cipher) : Cipher :=
  ⟨mul out.a (power input.a (q-1)), mul out.b (power input.b (q-1))⟩

/-- Compare the encrypted schedule with an encryption of its candidate
index at nonce zero. Compare each tally column with the exact product
computed by the private selection rule for that schedule. -/
def alternative (inv : Inventory) (total : List Cipher) (slots : List Nat) (index : Nat) :
    Except String (List Equation) := do
  let product ← candidate slots inv.rows
  let label : Cipher := ⟨1, power g index⟩
  let link : Equation := ⟨inv.registryKey, quotient inv.assignment label⟩
  return link :: total.zipWith (fun out expected =>
    ⟨inv.tallyKey, quotient out expected⟩) product

def statements (inv : Inventory) (total : List Cipher) :
    Except String (List (List Equation)) := do
  require (inv.election.size == 32 && inv.rows.length == 3 &&
    inv.rows.all (fun row => row.length == 2) && total.length == 2) "private.shape"
  require (inv.registryKey != inv.tallyKey && inv.registryKey != 1 && inv.tallyKey != 1 &&
    member inv.registryKey && member inv.tallyKey && inv.assignment.valid &&
    inv.rows.all (fun row => row.all Cipher.valid) && total.all Cipher.valid) "private.group"
  let alphas := inv.assignment.a :: ((inv.rows.flatten ++ total).map Cipher.a)
  require (alphas.eraseDups.length == alphas.length) "private.nonce"
  let alts ← schedules.zipIdx.mapM fun (slots,index) => alternative inv total slots index
  -- Publishing an unchanged candidate product would identify a possible
  -- winning subset by direct comparison. Enforce fresh, separate masks.
  for branch in alts do
    let [_,left,right] := branch | throw "private.shape"
    require (left.pair.a != 1 && right.pair.a != 1 && left.pair.a != right.pair.a) "private.nonce"
  return alts

end SafeVote.Reconcile.Hidden
