import SafeVote.Format2.ShuffleFile
import SafeVote.Format2.ShuffleLarge

/-! File-backed integer proof at 955 single-ciphertext rows. Source matrices
and commitments come from the independent public test prover. Run one native
trial at a time to retain elapsed time and peak RSS for each outcome. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def n := 955
private def w := 1

private def digest (b : Bytes) : IO Digest := do
  if sz : b.size = 32 then return ⟨b,sz⟩ else throw (IO.userError "expected digest")

private def rows (path : System.FilePath) : IO ShuffleTranscript.Rows := do
  let raw ← IO.FS.readBinFile path
  let .ok (.array values) := Cbor.decode ⟨4,2*1024*1024⟩ raw | throw (IO.userError "matrix")
  unless values.length == n do throw (IO.userError "row count")
  values.mapM fun row => do
    let .array [.array [.bytes a,.bytes b]] := row | throw (IO.userError "single-ciphertext row")
    return [(a,b)]

/-- A regular file contributes up to one MiB per read. Flip the low bit of
the final permuted response for the changed case; the checked reader still
requires the new scalar to be in range before verification runs. -/
private def source (path : System.FilePath) (trial : String) :
    IO (IO (Option ShuffleTransport.Chunk)) := do
  let handle ← IO.FS.Handle.mk path .read
  let index ← IO.mkRef 0
  return do
    let i ← index.get
    let chunk ← handle.read ShuffleTransport.chunkBytes.toUSize
    if chunk.isEmpty then return none
    index.set (i+1)
    if i == 1 then
      if trial == "changed" then
        return some ⟨i, chunk.set! (chunk.size-1) (chunk[chunk.size-1]! ^^^ 1)⟩
      if trial == "truncated" then return some ⟨i,chunk.extract 0 (chunk.size-1)⟩
    return some ⟨i,chunk⟩

private def refuse {α : Type} (r : Check α) (expected : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {expected}")
  | .error seen => unless seen == expected do throw (IO.userError s!"expected {expected}, got {seen}")

def main (args : List String) : IO Unit := do
  let [dir, trial] := args | throw (IO.userError "expected DIRECTORY honest|changed|wrong-root|truncated")
  unless ["honest","changed","wrong-root","truncated"].contains trial do throw (IO.userError "unknown trial")
  let dir : System.FilePath := dir
  let path := dir / "proof.cbor"
  let load := fun name => IO.FS.readBinFile (dir / name)
  let pinned ← digest (← load "proof-root.bin")
  unless Hash.Sha256.Hex.encode pinned.val ==
      "b1fc8e916f615d7186773e31bbfef2010ea9cf1ddf23d86c27023c89deb7fa79" do
    throw (IO.userError "unexpected 955-row fixture root")
  let parseStart ← IO.monoMsNow
  let expected ← match trial with
    | "changed" => do
      let changed ← IO.ofExcept (← (ShuffleTransport.fileRoot n w (← source path trial)).run)
      unless changed != pinned.val do throw (IO.userError "changed proof root")
      digest changed
    | "wrong-root" => digest (pinned.val.set! 0 (pinned.val[0]! ^^^ 1))
    | _ => pure pinned
  let checked ← (ShuffleFile.readChecked n w expected (← source path trial)).run
  let parseMs := (← IO.monoMsNow) - parseStart
  if trial == "wrong-root" || trial == "truncated" then
    let why := if trial == "wrong-root" then "row.body-digest" else "invalid-wire"
    refuse checked why
    IO.println s!"{trial} {why} readMs={parseMs}"
    return
  let body ← IO.ofExcept checked
  let c : ShuffleTranscript.Context := ⟨← digest (← load "code.bin"), ← digest (← load "root.bin"),
    ← digest (← load "unit.bin"),0,1, ← digest (← load "input.bin"),← load "key.bin"⟩
  let before ← rows (dir / "before.cbor")
  let after ← rows (dir / "after.cbor")
  let start ← IO.monoMsNow
  let answer := ShuffleLarge.verifyChecked c before after body.val n w body.property
  if trial == "changed" then refuse answer "proof.shuffle" else IO.ofExcept answer
  let result := if trial == "changed" then "proof.shuffle" else "accepted"
  IO.println s!"{trial} {result} rows={n} width={w} readMs={parseMs} verifyMs={(← IO.monoMsNow)-start}"
