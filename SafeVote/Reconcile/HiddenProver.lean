import SafeVote.Reconcile.HiddenOr

/-! Prover for the bounded private-selection research profile. The caller
supplies independent fresh scalars for every invocation. No randomness or
secret state is generated or retained by this module. -/
namespace SafeVote.Reconcile.Hidden
open Profile

/-- One fixed block per alternative: a challenge slot followed by the profile’s
value slots. Simulated branches publish their challenge and active values.
The selected branch uses its active values only as secret blinders. -/
private def proveFor (profile : OrProfile) (context : Bytes) (alternatives : List (List Equation)) (index : Nat)
    (secrets coins : List Nat) : Except String (List Branch) := do
  let stride := profile.maxEquations + 1
  require (context.size < 2^32 && validFor profile alternatives) "hidden.statement"
  let some chosen := alternatives[index]? | throw "hidden.witness"
  require (secrets.length == chosen.length && secrets.all (· < q)) "hidden.witness"
  require (coins.length == stride * alternatives.length && coins.all (· < q)) "hidden.coins"
  require ((chosen.zip secrets).all fun (eq, r) =>
    eq.pair.a == power g r && eq.pair.b == power eq.key r) "hidden.witness"

  let slots := coins.toArray
  let mut prepared : Array Branch := #[]
  let mut commitments : Array (List Bytes) := #[]
  let mut simulated := 0
  for (eqs, i) in alternatives.zipIdx do
    let start := stride * i
    let challengeSlot := slots[start]!
    let values := (slots.extract (start + 1) (start + 1 + eqs.length)).toList
    let spare := slots.extract (start + 1 + eqs.length) (start + stride)
    require (spare.all (· != 0)) "hidden.coins"
    let c := if i == index then 0 else challengeSlot
    if i == index then
      require (challengeSlot != 0 && values.all (fun w => w != 0 && coins.count w == 1))
        "hidden.coins"
    else
      simulated := (simulated + c) % q
    let branch : Branch := ⟨c, values⟩
    prepared := prepared.push branch
    commitments := commitments.push (reconstruct eqs branch)

  let publicChallenge := challengeFor profile context alternatives commitments.toList
  let c := (publicChallenge + q - simulated) % q
  let some selected := prepared[index]? | throw "hidden.witness"
  let responses := selected.values.zipWith (fun w r => (w + q - (c * r) % q) % q) secrets
  let proof := (prepared.set! index ⟨c, responses⟩).toList
  require (verifyFor profile context alternatives proof) "hidden.proof"
  return proof

def proveOr := proveFor .selection

/-- Thirteen caller-supplied scalars per wide branch. Active values of the
    chosen branch must be nonzero and unique across the entire draw. -/
def proveWide := proveFor .wide

end SafeVote.Reconcile.Hidden
