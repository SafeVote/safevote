import SafeVote.Reconcile.Selection
import SafeVote.Profile.Int4096

/-! All keys, marks and identifiers are synthetic. No tally is released. -/
open SafeVote.Profile SafeVote.Reconcile SafeVote.Reconcile.Selection

private def plan : Plan :=
  ⟨"trial", "priority", 100, 200, [.provisional, .remote, .mail, .backup, .inPerson],
   ["east", "west"], [⟨"a", "ward", "style", true⟩, ⟨"b", "ward", "style", true⟩],
   [⟨"old", "a", .remote, 100, 140⟩, ⟨"new", "a", .remote, 140, 200⟩,
    ⟨"hold", "a", .provisional, 100, 200⟩, ⟨"other", "b", .remote, 100, 200⟩]⟩

private def ballot (token person : String) (channel : Channel) (epoch time nonce : Nat)
    (yes : Bool) : Submission :=
  ⟨⟨"trial", token, person, "ward", "style", channel, token, epoch, 1, time⟩,
    [int4096.lifted (power g 7) nonce yes.toNat, int4096.lifted (power g 7) (nonce+1) (!yes).toNat]⟩

private def expect (s : Snapshot) (claim : Claim) (error : String := "") : IO Unit := do
  match verify s claim with
  | .ok _ => unless error.isEmpty do throw (IO.userError s!"expected {error}")
  | .error e => unless e == error do throw (IO.userError s!"got {e}, expected '{error}'")

def main : IO Unit := do
  let old := ballot "old" "a" .remote 100 139 11 false
  let new := ballot "new" "a" .remote 140 140 13 true
  let hold := ballot "hold" "a" .provisional 100 141 15 false
  let other := ballot "other" "b" .remote 100 120 17 false
  let reviews : List Review := plan.reviewers.map fun reviewer =>
    ⟨"trial", "hold", "a", reviewer, false, "duplicate"⟩
  let s : Snapshot := ⟨"definition", "ward", "style", 2, plan, [old, other, hold, new], reviews⟩
  let claim : Claim := ⟨s, ["other", "new"], List.zipWith Cipher.times other.vector new.vector⟩
  expect s claim
  let change := fun (t : Snapshot) => expect s {claim with inventory := t} "different-inventory"
  change {s with definition := "another"}
  change {s with plan := {plan with precedence := plan.precedence.reverse}}
  change {s with reviews := reviews.map fun r => {r with approve := true}}
  change {s with submissions := [other, hold, new]}
  change {s with submissions := [old, old, other, hold, new]}
  change {s with submissions := [other, old, hold, new]}
  change {s with submissions := [{old with vector := new.vector}, other, hold, {new with vector := old.vector}]}
  change {s with submissions := [{old with row := {old.row with token := "new"}}, other, hold, new]}
  let corrupt := fun (v : Submission) (why : String) =>
    let t := {s with submissions := [v, other, hold, new]}
    expect t {claim with inventory := t} why
  corrupt new "duplicate-return"
  corrupt {old with vector := []} "invalid-vector"
  corrupt {old with vector := [⟨0, 1⟩, ⟨1, 0⟩]} "invalid-vector"
  corrupt {old with row := {old.row with token := "new"}} "wrong-or-inactive-credential"
  expect s {claim with ids := ["new", "other"]} "wrong-selection"
  expect s {claim with ids := ["other", "new", "new"]} "wrong-selection"
  expect s {claim with aggregate := []} "wrong-aggregate"
  -- The older ballot and the other voter both voted no. The test key
  -- opens their aggregate to [0,2], even though the valid result is [1,1].
  let wrong := List.zipWith Cipher.times other.vector old.vector
  let opensAs := fun (xs : List Cipher) (counts : List Nat) =>
    (xs.zip counts).all fun (ct, count) => ct.b == mul (power ct.a 7) (power g count)
  unless wrong.length == 2 && opensAs wrong [0,2] && opensAs claim.aggregate [1,1] &&
      !opensAs wrong [1,1] do throw (IO.userError "unexpected synthetic decryption")
  expect s {claim with aggregate := wrong} "wrong-aggregate"
  -- Both of a's returns give the right totals while excluding b.
  let same := List.zipWith Cipher.times old.vector new.vector
  unless opensAs same [1,1] do throw (IO.userError "unexpected same-total subset")
  expect s {claim with aggregate := same} "wrong-aggregate"
  -- A fresh encryption of the right counts is also the wrong product.
  let fresh := [int4096.lifted (power g 7) 41 1, int4096.lifted (power g 7) 43 1]
  unless opensAs fresh [1,1] do throw (IO.userError "unexpected fresh encryption")
  expect s {claim with aggregate := fresh} "wrong-aggregate"
  let empty := {s with submissions := [], reviews := []}
  expect empty ⟨empty, [], [⟨1,1⟩, ⟨1,1⟩]⟩
  let zero := {empty with width := 0}
  expect zero ⟨zero, [], []⟩ "invalid-width"
  let huge := {empty with width := 2^64}
  expect huge ⟨huge, [], []⟩ "wrong-aggregate"
  IO.println "Private inventory, winners and encrypted columns agree. Wrong subset refused."
