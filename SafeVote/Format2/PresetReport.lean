import SafeVote.Format2.PolicyPreset
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.TallyReport

/-! # Witnessed elections subject to one independently pinned policy preset

The input is one length-prefixed preset body and one unmodified SVD1 or
SVT1 packet. The command selects which evidence the caller requires. -/
namespace SafeVote.Format2.PresetReport
open Profile

def maxBytes := 4 + PolicyPreset.maxBytes + TallyWire.maxBytes

def check (tally : Bool) (definitionPin electionCode presetPin input : Bytes) :
    Check String := do
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let expected ← DefinitionReport.digest presetPin
  let (body, packet) ← TallyReport.pair PolicyPreset.maxBytes input
  let template ← PolicyPreset.prepare Definition.profileCaps expected body
  let mode := Definition.Mode.testPreset template.val
  if tally then
    let result ← TallyReport.read mode pin code packet
    let closed := result.closed
    let fields := TallyReport.fields result.tally.anchored.log.checkpoint
      closed.canvass.body.root closed.counted.length closed.votingUnknown
      closed.canvassUnknown result.tally.results
    let text := (Lean.Json.mkObj (DefinitionReport.presetFields mode ++ fields)).compress
    require (text.utf8ByteSize ≤ TallyWire.maxBytes) "limits.exceeded"
    return text
  else
    let x ← DefinitionWire.read packet
    DefinitionReport.report code (← DefinitionTimeline.verify mode pin code x)

end SafeVote.Format2.PresetReport
