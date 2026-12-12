import SafeVote.Format2.Canvass

open SafeVote.Format2.Canvass

private def key (n : UInt8) : ByteArray := ⟨Array.replicate 32 n⟩

def main : IO Unit := do
  let a := key 0
  let b := key 1
  let old : Ballot := ⟨a, key 2, 7⟩
  let other : Ballot := ⟨b, key 3, 8⟩
  let newer : Ballot := ⟨a, key 4, 10⟩
  let pick := fun reviewed ds void =>
    select [a,key 17,b] (eligible reviewed ds (fun h => if h == a then void else none))
      [old,other,newer]
  let reject : Ruling := ⟨a, some newer.tracker, "rejected", "reason.credential"⟩
  let cure := { reject with status := "cured" }
  let bar : Ruling := ⟨a, none, "not-counted", "reason.ineligible"⟩
  let restore := { bar with status := "accepted" }
  let acceptOld : Ruling := ⟨a,some old.tracker,"accepted", "reason.eligible"⟩
  let tests : List (Bool × List Ruling × Option UInt64 × List Ballot) := [
    (false, [], none, [newer,other]), (true, [], none, []),
    (false, [reject], none, [old,other]), (false, [reject], some 9, [other]),
    (false, [reject,cure], some 9, [newer,other]),
    (false, [reject,cure,reject], none, [old,other]),
    (false, [reject,cure,bar], none, [other]),
    (false, [bar,reject,restore], none, [old,other]),
    (true, [acceptOld,reject], none, [old]), (true, [acceptOld,reject], some 9, []),
    (true, [reject,cure], some 9, [newer]), (true, [reject,cure,bar], none, []),
    (true, [bar,restore], none, []), (true, [acceptOld,bar,restore], none, [old]),
    (false, [], some 11, [other])]
  for ((reviewed,ds,cutoff,expected),i) in tests.zipIdx do
    unless pick reviewed ds cutoff == expected do throw (IO.userError s!"wrong selection {i}")
  IO.println s!"{tests.length} canvass cases passed for fallback, voids, review, cures and channel precedence."
