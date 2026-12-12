import SafeVote.Format2.IntakeReplyCommand
import SafeVote.Format2.CeremonyStream
import SafeVote.Format2.LogStream
import SafeVote.Format2.Command
import SafeVote.Format2.DisputeCommand

/-- The public executable accepts only bounded Format 2 requests. -/
def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  if let "check-intake-step" :: rest := args then
    return ← SafeVote.Format2.IntakeReplyCommand.runStep input rest
  if let "verify-intake-reply" :: rest := args then
    return ← SafeVote.Format2.IntakeReplyCommand.run input rest
  if let "verify-ceremony-stream" :: rest := args then
    return ← SafeVote.Format2.CeremonyStream.run input rest
  if let "check-log-prefix-stream" :: rest := args then
    return ← SafeVote.Format2.LogStream.run input rest
  if let "verify-admission-dispute" :: rest := args then
    return ← SafeVote.Format2.DisputeCommand.run input rest
  if let "verify-admission-dispute-sources" :: rest := args then
    return ← SafeVote.Format2.DisputeCommand.run input rest true
  if let "verify-amended-admission-dispute" :: rest := args then
    return ← SafeVote.Format2.DisputeCommand.runAmended input rest
  SafeVote.Format2.Command.run input args
