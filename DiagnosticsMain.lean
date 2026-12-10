import SafeVote.Cbor.Tool
import SafeVote.Log.Command
import SafeVote.Format2.HeaderCommand

/-- Test-only batch protocols. Neither the poll nor the legacy service
    exposes these unbounded line-oriented commands. -/
def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  match args with
  | "cbor" :: rest => SafeVote.Cbor.command input rest
  | ["ballot-header"] => SafeVote.Format2.HeaderCommand.serve input (← IO.getStdout)
  | ["log"] => SafeVote.Log.Command.serve input (← IO.getStdout)
  | _ => IO.println "refuse invalid-arguments"; return 1
