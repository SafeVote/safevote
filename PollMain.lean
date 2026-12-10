import SafeVote.Format2.Command

/-- The poll host has no default request format or diagnostic batch tools. -/
def main (args : List String) : IO UInt32 := do
  SafeVote.Format2.Command.run (← IO.getStdin) args do
    IO.println "refuse invalid-arguments"
    return 1
