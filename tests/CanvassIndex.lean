import SafeVote.Format2.Canvass

/-! Executable selection controls with opaque handles. The county-size case
    exercises the compiled public selector without constructing a signed election. -/
namespace CanvassIndex
open SafeVote.Format2.Canvass

private def id (i : Nat) : ByteArray :=
  let leading := ByteArray.mk (Array.replicate 29 0)
  ((leading.push (i / 65536).toUInt8).push (i / 256).toUInt8).push i.toUInt8

private def ballot (handle position : Nat) : Ballot :=
  ⟨id handle, id position, position⟩

def run : IO Unit := do
  -- Slot 1 falls back after a rejection; the abstaining slot has no entry.
  -- Duplicate slots, unlisted ballots and non-position-sorted input retain
  -- the direct specification's behavior on unrestricted arguments.
  let rows := [ballot 1 5, ballot 2 4, ballot 1 6, ballot 3 7, ballot 2 1]
  let handles := [id 2, id 1, id 4, id 2]
  unless select handles (fun b => b.position != 6) rows =
      [ballot 2 1, ballot 1 5, ballot 2 1] do
    throw <| IO.userError "wrong selection or roster order"
  unless (select handles (fun _ => false) rows).isEmpty do
    throw <| IO.userError "ineligible ballot selected"
  let n := 48898
  let slots := (List.range n).map id
  let first := (List.range n).map fun i => ballot i i
  let replacements := [ballot 0 n, ballot (n-1) (n+1)]
  let chosen := select slots.reverse (fun b => b.position != n+1) (first ++ replacements)
  unless chosen.map Ballot.position = (List.range n).reverse.map (fun i => if i == 0 then n else i) do
    throw <| IO.userError "county-size selection differs from expected positions"

end CanvassIndex

def main := CanvassIndex.run
