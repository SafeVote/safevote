import SafeVote.Format2.CloseCommand
import SafeVote.Format2.TestMixStage
import SafeVote.Format2.TestOpenFactors
import SafeVote.Format2.TestBallotsRow
import SafeVote.Format2.TestOpenUnitWire

/-! Build a signed shuffle and opening for one binary test measure. Rebuild
    each request from the same checked prefix, rehearsal seed and signatures.
    Only the final public attachments enter the SVU1 record. -/
namespace SafeVote.Format2.TestOpenUnit
open Profile PacketReader
open Lean (Json toJson)

private def limit := 16 * 1024 * 1024
private def signatureBytes := 3405
def maxBytes := 32 + 4 + limit + 5 * (4 + signatureBytes)

private def frames : Reader (Bytes × List Bytes) := do
  let prior ← frame limit false
  let cursor ← get
  let width := 4 + signatureBytes
  let remaining := cursor.input.size - cursor.pos
  unless remaining % width == 0 && remaining / width ≤ 5 do throw "invalid-wire"
  let signatures ← many (remaining / width) do
    let signature ← frame signatureBytes false
    unless signature.size == signatureBytes do throw "invalid-wire"
    pure signature
  return (prior, signatures)

private def encoded (raw : Bytes) : Check Json := do
  require (raw.size ≤ limit) "limits.exceeded"
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

private def request (role : String) (signer : UInt64) (message : Bytes) : Check String := do
  return (Json.mkObj [("role", toJson role), ("signer", toJson signer.toNat),
    ("statement", ← encoded message)]).compress

def next (pin code seed : Digest) (prior : Bytes) (signatures : List Bytes) : Check String := do
  let (history, suffix) ← OpenTallyWire.unpack prior
  require (suffix.units.isEmpty && suffix.counts.isEmpty && suffix.note.isEmpty) "tally.suffix"
  let (closed, _) ← CloseCommand.checkedOpenSums pin code history suffix.sums
  OpenAdmission.binaryTest closed.definition
  let a := closed.definition.election.authorities
  let keys := closed.verified.admitted.result.keys
  let root := closed.verified.canvass.body.root
  let [plan] ← MixInput.derive closed.verified | throw "tally.unit"
  let result ← TestMixStage.mix closed plan seed (signatures.take 2)
  let .ok (mixed,stage) := result
    | let .error (index, message) := result | throw "invalid-wire"
      return ← request "mix-row" index message
  let opened ← TestOpenFactors.openings a code root keys stage seed.val ((signatures.drop 2).take 2)
  let .ok factors := opened
    | let .error (index, message) := opened | throw "invalid-wire"
      return ← request "open-row" index message
  let reports ← TestBallotsRow.reports a code root keys stage factors (signatures.drop 4)
  let .ok ballots := reports
    | let .error message := reports | throw "invalid-wire"
      return ← request "ballots-row" 0 message
  let unit := TestOpenUnitWire.encode mixed factors ballots
  let _ ← TestOpenUnitWire.append pin code prior unit
  return (Json.mkObj [("unit", ← encoded unit)]).compress

def check (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (input.size ≥ 36) "invalid-wire"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let seed ← DefinitionReport.digest (input.extract 0 32)
  let ((prior, signatures), _) ← frames.run {input, pos := 32}
  next pin code seed prior signatures

end SafeVote.Format2.TestOpenUnit
