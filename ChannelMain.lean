import SafeVote.Reconcile.ChannelCommand
import SafeVote.BoundedInput

open SafeVote

/-- Keep office evidence on stdin and out of the voting service. -/
def main (args : List String) : IO UInt32 := do
  let limit := if args.head? == some "office" then Reconcile.ChannelCommand.officeLimit
    else Format2.DefinitionWire.maxBytes
  match Reconcile.ChannelCommand.run args (← readRequest (← IO.getStdin) limit) with
  | .ok result => IO.println result; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1
