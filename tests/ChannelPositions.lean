import ChannelCases
import SafeVote.Reconcile.ChannelVectors

/-! Freeze an ordered seven-row public table and enumerate every private
interpretation of its positions at each public channel priority. -/
open SafeVote SafeVote.Profile SafeVote.Reconcile SafeVote.Reconcile.Selection
namespace ChannelPositions

private def assertThat (condition : Bool) (message : String) : IO Unit :=
  unless condition do throw (IO.userError message)

/-- Unique, valid group elements allow the observed tally to identify the
selected public position in this test. -/
private def tagged (i : Nat) : Cipher :=
  ⟨power g (2*i+1), power g (2*i+2)⟩

private def publicRows : List (List Cipher) :=
  (List.range 7).map fun i => (List.range 4).map fun j => tagged (4*i+j)

/-- Latest eligible row per channel. The independent policy oracle walks
the published priority from left to right and skips ineligible channels. -/
private def winningRow (rotation : Nat) (sparse rejected : Bool) : IO Nat := do
  let latest : List (Option Nat) :=
    [some 1, some 3, some 4, if sparse then none else some 5,
      if sparse || rejected then none else some 6]
  let some winner := ((latest.drop rotation ++ latest.take rotation).filterMap id).head?
    | throw (IO.userError "missing eligible channel")
  return winner

private def snapshotControls {pin code : Format2.Digest}
    {view : Format2.TallyReport.View .test pin code} (case : ChannelCases.Case view)
    (rejected : Bool) : IO Unit := do
  let s := case.snapshot
  let accepts := ChannelProof.accepts case.priority case.sparse rejected
  assertThat (accepts s) "signed channel profile failed"
  let old :: tail := s.submissions | throw (IO.userError "missing first remote return")
  let grant :: more := s.plan.grants | throw (IO.userError "missing first remote grant")
  assertThat (old.row.channel == .remote && !case.claim.ids.contains old.row.id &&
    grant.token == old.row.token && grant.since == 10 && grant.untilTime == 15)
    "expected older losing remote return"
  assertThat (!(accepts {s with submissions := tail})) "accepted a missing losing return"
  assertThat (!(accepts {s with plan := {s.plan with grants := more}})) "accepted a missing grant"
  let changed := {grant with untilTime := 14}
  assertThat (!(accepts {s with plan := {s.plan with grants := changed :: more}}))
    "accepted a changed interval on a losing grant"

def run : IO Unit := do
  let cases := (← ChannelCases.catalogue).cases
  let casesByRule := cases.zip ChannelProof.catalogue
  assertThat (cases.length == 15 && ChannelProof.catalogue.length == 15) "expected 15 signed profiles"
  for (profile,rotation,sparse,rejected) in casesByRule do
    assertThat (profile.priority == rotation && profile.sparse == sparse) "signed profile order"
    snapshotControls profile rejected

  let rows := publicRows
  assertThat (rows.eraseDups.length == 7) "public tags must be distinct"
  let mut tested := 0
  for rotation in [:5] do
    let mut wins := Array.replicate 7 0
    let mut losses := Array.replicate 7 0
    for (sparse,rejected) in ChannelProof.shapes do
      let canonical ← winningRow rotation sparse rejected
      if !sparse && !rejected then
        assertThat (some canonical == [1,3,4,5,6][rotation]?) "full profile winner changed"
      let n := if sparse then 5 else 7
      for shift in [:7] do
        -- If public = canonical.rotateLeft shift, canonical[j] is public[j-shift mod 7].
        let atPublic := fun j => (j + 7 - shift) % 7
        let sourceOrder := rows.rotateRight shift
        let aggregate ← ChannelCases.checked (ChannelProof.aggregate rotation sparse rejected sourceOrder)
        let active := sourceOrder.take n
        let first ← ChannelCases.checked (ChannelProof.product rotation sparse rejected (active.map (·.take 2)))
        let second ← ChannelCases.checked (ChannelProof.product rotation sparse rejected (active.map (·.drop 2)))
        assertThat (aggregate == first ++ second) "aggregate disagrees with its two channel products"
        let position := rows.idxOf aggregate
        assertThat (position == atPublic canonical) s!"incorrect public position at {rotation}/{sparse}/{rejected}/{shift}"
        wins := wins.modify position (· + 1)
        for j in [:n] do
          if j != canonical then
            let i := atPublic j
            assertThat (rows[i]? == active[j]? && i != position) "incorrect losing position"
            losses := losses.modify i (· + 1)
        tested := tested + 1
    assertThat (wins.all (· == 3) && losses.all (· == 16)) s!"incomplete public positions for priority {rotation}"
  assertThat (tested == 105) "incomplete profile/shift matrix"
  IO.println "105 private interpretations checked. Each public position wins 3 times and loses 16 times per priority."

end ChannelPositions

def main : IO Unit := ChannelPositions.run
