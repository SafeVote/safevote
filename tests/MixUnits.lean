import SafeVote.Format2.MixUnits
import Hash.Sha256.Hex

open SafeVote.Cbor SafeVote.Format2 SafeVote.Format2.MixUnits

private def code : Digest := ⟨⟨Array.replicate 32 0⟩, Array.size_replicate⟩
private def group : Token := .of "local"

private abbrev Result := List (List Token × Bool × List (Nat × List Token))

private def check (label : String) (ids : List Token) (minimum : Nat)
    (selections : List (List Token)) (want : Result) : IO Unit := do
  let counted := selections.zipIdx.map fun (cs, idx) => Ballot.mk idx cs
  let units ← IO.ofExcept (derive code group ids minimum counted)
  let got := units.map fun u => (u.contests, u.merged, u.ballots.map fun b => (b.ref, b.contests))
  unless got == want do throw (IO.userError s!"{label}: wrong contests, references or ballot order")
  for u in units do
    unless u.id == digest code group u.contests u.merged do throw (IO.userError s!"{label}: unit ID")

private def refuse (ids : List Token) (selections : List (List Token)) : IO Unit := do
  let counted := selections.zipIdx.map fun (cs, idx) => Ballot.mk idx cs
  match derive code group ids 3 counted with
  | .error "tally.unit" => pure ()
  | _ => throw (IO.userError "invalid contest list accepted or wrong refusal")

private def checkDigest (label : String) (id : Digest) (hex : String) : IO Unit := do
  unless Hash.Sha256.Hex.encode id.val == hex do throw (IO.userError s!"{label}: digest mismatch")

def main : IO Unit := do
  let a := Token.of "a"
  let b := Token.of "b"
  let c := Token.of "c"
  let d := Token.of "d"
  let ids := [b,a,c]
  -- Independent SHA-256 values over literal CBOR arrays and the sv2/mix-unit domain.
  checkDigest "natural" (digest code group ids false)
    "469a5d65e71447b3f80e31fe1a1261d4470b4489fbe9bcb28c68e0be13fcb03e"
  checkDigest "merged" (digest code group ids true)
    "2999a1687e9d9173bbba90cabe3ac1667111d01c6cf0c18d3c100406eaefff7b"
  checkDigest "other group" (digest code (.of "town") ids true)
    "bc8f3e99aa455b8095e06c384c0962350f454db5b64dfd428b7ea2a5f61dd7af"
  check "no counted ballots" ids 5 [] []
  check "no participating ballot" ids 5 [[],[]] []
  check "only unit stays natural even below minimum" ids 9 [[],[a,b],[],[b,a]]
    [([b,a], false, [(1,[b,a]), (3,[b,a])])]
  check "zero minimum" ids 0 [[c],[a]]
    [([a],false,[(1,[a])]), ([c],false,[(0,[c])])]
  check "all units short, insufficient turnout" ids 8 [[a],[b],[],[a]]
    [(ids, true, [(0,[a]), (1,[b]), (3,[a])])]
  -- Two short units meet the minimum together. A valid natural unit has the
  -- same layout as the merged unit and remains independently identifiable.
  check "short sum reaches minimum" [b,a] 3 [[a],[a,b],[b],[b,a],[b],[a,b]]
    [([b,a], false, [(1,[b,a]), (3,[b,a]), (5,[b,a])]),
     ([b,a], true, [(0,[a]), (2,[b]), (4,[b])])]
  -- c and d both have two ballots. c is first both in the log and in the
  -- definition. The digest of d starts with a0, the digest of c with d9.
  check "equal-size donors use digest order" [c,a,d] 2 [[c],[d],[a],[],[c],[d]]
    [([c],false,[(0,[c]), (4,[c])]),
     ([c,a,d],true,[(1,[d]), (2,[a]), (5,[d])])]
  -- With an extra d ballot, c is smaller and wins despite its higher digest.
  check "size precedes digest" [c,a,d] 2 [[c],[d],[a],[],[c],[d],[d]]
    [([d],false,[(1,[d]), (5,[d]), (6,[d])]),
     ([c,a,d],true,[(0,[c]), (2,[a]), (4,[c])])]
  refuse [a,a] []
  refuse ids [[a,d]]
  refuse ids [[a,b,a]]
  IO.println "Mix units match the counted selections, merge policy, digest vectors and log order."
