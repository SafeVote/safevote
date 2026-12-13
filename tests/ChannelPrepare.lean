import ChannelCases
import SafeVote.Reconcile.ChannelSources
import SafeVote.Reconcile.ChannelCodec
import SafeVote.Reconcile.ChannelProver

/-! Private compilation and independent comparison to the original signed
election. Public replay needs none of these records or private openings. -/
namespace ChannelPrepare
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Reconcile
open SafeVote.Reconcile.ChannelProof

private def labels {pin code} {view : TallyReport.View .test pin code}
    (c : ChannelCases.Case view) : List Bytes :=
  validatedLabels c.recordDigest c.anchor c.snapshot c.offices c.pins c.signatures c.evidence

private def checked {α : Type} (result : Except String α) : IO α :=
  IO.ofExcept result

def prepare (data : ChannelCases.Loaded) (index : Nat) (coins : List Nat) : IO Bytes := do
  unless coins.length == 62 || coins.length == 339 do throw (IO.userError "private.coins")
  let some actual := data.cases[index]? | throw (IO.userError "private.case")
  let secret :: draws := coins | throw (IO.userError "private.key")
  let key := power g secret
  let start := 3 * actual.priority
  let options := (data.cases.drop start).take 3
  let full :: _ := options | throw (IO.userError "private.cases")
  let rows := full.snapshot.submissions.map Selection.Submission.vector
  -- Establish that every template really is the authenticated book for
  -- its shape. No signed verdict or caller-supplied subset drives selection.
  unless options.length == shapes.length do throw (IO.userError "private.cases")
  for (c,(sparse,rejected)) in options.zip shapes do
    let input := c.snapshot.submissions.map Selection.Submission.vector
    unless c.priority == actual.priority && accepts actual.priority sparse rejected c.snapshot &&
        input == rows.take (expectedCount sparse) do throw (IO.userError "private.template")
    let selected ← checked (product c.priority sparse rejected input)
    unless selected == c.claim.aggregate do throw (IO.userError "private.product")
  let some choice := draws[60]? | throw (IO.userError "private.origin")
  unless 0 < choice && choice ≤ (q-1) / origins * origins do throw (IO.userError "private.origin")
  let origin := (choice - 1) % origins
  let closing := draws.take 60
  let witness := sourceLabels actual.recordDigest actual.anchor actual.snapshot actual.offices
    actual.pins actual.signatures
  let c ← checked (prepareClose actual.priority key origin (options.map labels) rows witness closing)
  if coins.length == 62 then return closeBytes c
  let packet ← checked (prove c (index - start) origin closing (draws.drop 61))
  -- Recover all four group elements of the inner ciphertext pair exactly.
  -- This uses the outer opening only in the private fixture process.
  unless packet.totals.map (openCoordinate secret) == coordinates actual.claim.aggregate do
    throw (IO.userError "private.opening")
  return packetBytes packet

end ChannelPrepare
