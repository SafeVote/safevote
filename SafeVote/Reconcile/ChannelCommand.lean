import SafeVote.Reconcile.ChannelBinding
import SafeVote.Reconcile.ChannelInput
import SafeVote.Reconcile.ChannelSelection

/-! Offline channel reconciliation in the test profile.
    Public replay never reads private inputs. The office path returns only
    a verdict, even though it checks every receipt and both inventories. -/
namespace SafeVote.Reconcile.ChannelCommand
open Format2

private def digest (hex : String) : Check Digest := do
  unless hex.utf8ByteSize == 64 do throw "invalid-arguments"
  let some raw := Hash.Sha256.Hex.decode? hex | throw "invalid-arguments"
  unless Hash.Sha256.Hex.encode raw == hex do throw "invalid-arguments"
  DefinitionReport.digest raw

private def order (s : String) : Check (List Channel) := do
  unless s.utf8ByteSize ≤ 64 do throw "invalid-arguments"
  let some cs := (s.splitOn ",").mapM Channel.parse | throw "invalid-arguments"
  unless completeOrder cs do throw "invalid-arguments"
  return cs

def officeLimit := 4 + Codec.maxBytes + DefinitionWire.maxBytes

/-- The three private pins are independent of the public election pins.
    The precedence order is taken only from the authenticated plan. -/
def office (pin code : Digest) (plan inventory reviews : String) (input : ByteArray) :
    Check String := do
  let _ ← digest plan
  let _ ← digest inventory
  let _ ← digest reviews
  Profile.require (input.size ≤ officeLimit) "limits.exceeded"
  let (privateData, cursor) ← PacketReader.frame Codec.maxBytes false {input}
  Profile.require (cursor.pos < input.size) "invalid-wire"
  Profile.require (input.size - cursor.pos ≤ DefinitionWire.maxBytes) "limits.exceeded"
  let (batch, openings) ← ChannelInput.read plan inventory reviews privateData
  let view ← AmendedTally.read (.testChannels batch.plan.precedence) pin code
    (input.extract cursor.pos input.size)
  let owners ← ChannelBinding.check view batch openings
  ChannelSelection.check view batch
  if ChannelBinding.rulingsMatch view batch owners then return "matched" else throw "channel.ruling"

/-- A successful verdict concerns the very same input frame, authenticated
    inventory and signed tally. A matching number of ballots alone would
    not establish the permutation of their individual trackers. -/
theorem office_matched {pin code plan inventory reviews input reply}
    (ok : office pin code plan inventory reviews input = .ok reply) :
    reply = "matched" ∧ ∃ privateData cursor batch openings view owners,
      PacketReader.frame Codec.maxBytes false {input} = .ok (privateData, cursor) ∧
      ChannelInput.read plan inventory reviews privateData = .ok (batch, openings) ∧
      AmendedTally.read (.testChannels batch.plan.precedence) pin code
        (input.extract cursor.pos input.size) = .ok view ∧
      ChannelBinding.check view batch openings = .ok owners ∧
      ChannelBinding.rulingsMatch view batch owners = true ∧
      (ChannelSelection.selectedTrackers view).Perm (ChannelSelection.remoteTrackers batch) := by
  unfold office at ok
  iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨data,cursor⟩, framed, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨batch,openings⟩, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨view, tally, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨owners, bound, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨⟨⟩, winners, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · rename_i rulings
    exact ⟨(Profile.Checked.pure_ok.mp ok).symm, data, cursor, batch, openings, view, owners,
      framed, checked, tally, bound, rulings, ChannelSelection.check_perm winners⟩
  · cases ok

def run (args : List String) (input : ByteArray) : Check String := do
  let op :: "test" :: d :: k :: rest := args | throw "invalid-arguments"
  let pin ← digest d
  let code ← digest k
  match op, rest with
  | "office", [p, i, r] => office pin code p i r input
  | _, [expected] =>
    let mode := Definition.Mode.testChannels (← order expected)
    match op with
    | "admissions" =>
      return AdmissionReport.report (← AdmissionReport.verify mode pin code (← AdmissionWire.read input))
    | "canvass" =>
      return AmendedCanvass.report (← AmendedCanvass.verify mode pin code (← AmendedCanvass.read input))
    | "tally" => return AmendedTally.report (← AmendedTally.read mode pin code input)
    | _ => throw "invalid-arguments"
  | _, _ => throw "invalid-arguments"

end SafeVote.Reconcile.ChannelCommand
