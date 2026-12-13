import SafeVote.Format2.IntakeReply
import WireVectors.Ballot
import WireVectors.Definition
import WireVectors.Encoding
import WireVectors.Guardian
import WireVectors.Intake
import WireVectors.Lifecycle
import WireVectors.Log
import WireVectors.Preset
import WireVectors.Roll
import WireVectors.Rows
import WireVectors.Tally

/-! Run the component checks in a single native process. The independent
    report reader compares this registry to the normative table in §12.1. -/
def main (args : List String) : IO Unit := do
  if let ["--chapter-five", path] := args then
    return ← WireVectors.Roll.runFile path
  if let ["--chapter-seven", path] := args then
    return ← WireVectors.Log.runPaths path
  unless args.isEmpty do
    throw (IO.userError "expected no arguments, --chapter-five PATH or --chapter-seven PATH")
  for code in SafeVote.Format2.IntakeReply.refusalCodes do
    IO.println s!"registry\t{code}"
  IO.println "suite\tBallot"
  WireVectors.Ballot.run
  IO.println "suite\tDefinition"
  WireVectors.Definition.run
  IO.println "suite\tEncoding"
  WireVectors.Encoding.run
  IO.println "suite\tGuardian"
  WireVectors.Guardian.run
  IO.println "suite\tIntake"
  WireVectors.Intake.run
  IO.println "suite\tLifecycle"
  WireVectors.Lifecycle.run
  IO.println "suite\tLog"
  WireVectors.Log.run
  IO.println "suite\tPreset"
  WireVectors.Preset.run
  IO.println "suite\tRoll"
  WireVectors.Roll.run
  IO.println "suite\tRows"
  WireVectors.Rows.run
  IO.println "suite\tTally"
  WireVectors.Tally.run
