import SafeVote.Format2.RecordingSession
import SafeVote.Format2.StreamIO

/-! One recording attempt per process. Only the note can follow the proposal.
    The signer checks the history independently. EOF closes this attempt. -/
namespace SafeVote.Format2.RecordingStream
open Profile StreamIO

private def verify (input output : IO.FS.Stream) (definition election : Bytes) :
    Session String := do
  let history ← field input DefinitionWire.maxBytes
  let ballot ← field input SubmissionWire.maxBytes
  let prepared ← liftExcept (RecordingSession.prepare definition election history ballot)
  line output prepared.proposal
  let note ← field input Log.maxNoteBytes
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  liftExcept (RecordingSession.finish prepared note)

private def reply (output : IO.FS.Stream) (operation : Session String) : IO UInt32 := do
  match ← operation.run with
  | .ok result => line output result; return 0
  | .error reason => line output ("refuse " ++ reason); return 1

def run (input output : IO.FS.Stream) (definition election : Bytes) : IO UInt32 :=
  reply output (verify input output definition election)

/-- Independent signer-side verification only. Readiness acknowledges the
    first frame, never a valid history or permission to sign. -/
def propose (input output : IO.FS.Stream) (definition election : Bytes) : IO UInt32 :=
  reply output do
    let history ← field input DefinitionWire.maxBytes
    let prepared ← liftExcept (ProposalSession.prepare definition election history)
    line output "ready"
    let ballot ← field input SubmissionWire.maxBytes
    unless (← input.read 1).isEmpty do throw "invalid-wire"
    liftExcept (ProposalSession.finish prepared ballot)

end SafeVote.Format2.RecordingStream
