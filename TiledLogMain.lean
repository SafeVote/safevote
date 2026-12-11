import SafeVote.Log.Publish
import SafeVote.Log.Note
import SafeVote.Log.WitnessCommand

open SafeVote.Log

private def number (s : String) : IO Nat := do
  let some n := s.toNat? | throw (IO.userError "invalid-arguments")
  unless s == toString n && n ≤ maxNumber do throw (IO.userError "invalid-arguments")
  return n

private def digest (s : String) : IO ByteArray := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid-arguments")
  unless b.size == 32 do throw (IO.userError "invalid-arguments")
  return b

def main (args : List String) : IO UInt32 := do
  if let "check-extension" :: rest := args then
    return ← WitnessCommand.run (← IO.getStdin) rest
  try
    let out ← match args with
    | ["empty-root"] => pure (Lean.toJson (Hash.Sha256.Hex.encode emptyHash))
    | ["append", dir, stage, count, old, origin] => do
      let entry ← SafeVote.readRequest (← IO.getStdin) maxEntryBytes
      let size ← number count
      let (root, paths) ← Publish.append dir stage size (← digest old) entry
      let some text := printCheckpoint ⟨origin.toUTF8, size + 1, root, []⟩
        | throw (IO.userError "log.checkpoint")
      pure (Lean.Json.mkObj [("root", Lean.toJson (Hash.Sha256.Hex.encode root)),
        ("text", Lean.toJson (Hash.Sha256.Hex.encode text)), ("paths", Lean.toJson paths)])
    | ["check-note", expected] => do
      let note ← SafeVote.readRequest (← IO.getStdin) (1024 * 1024)
      let some (signed, _) := readSigned note | throw (IO.userError "log.checkpoint")
      unless note.size ≤ 1024 * 1024 && !signed.lines.isEmpty &&
          Hash.Sha256.Hex.encode signed.text == expected do throw (IO.userError "log.checkpoint")
      pure (Lean.Json.bool true)
    | ["proof", dir, m, n, old, current] => do
      Publish.proof dir (← number m) (← number n) (← digest old) (← digest current)
    | _ => throw (IO.userError "invalid-arguments")
    IO.println out.compress
    return 0
  catch e =>
    IO.eprintln e.toString
    return 1
