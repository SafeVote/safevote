import SafeVote.Format2.ShuffleLarge
import SafeVote.Format2.ShuffleFile

/-! File adapters for the integer shuffle diagnostic. The caller supplies the
row count. Read one canonical test-fixture item at a time and keep its payload.
Group membership is checked by the verifier that consumes the matrix or bases. -/
namespace ShuffleScaleInput
open SafeVote SafeVote.Format2 SafeVote.Profile

private def readExact (handle : IO.FS.Handle) (length : Nat) : IO Bytes := do
  let mut bytes ← handle.read length.toUSize
  while bytes.size < length do
    let more ← handle.read (length - bytes.size).toUSize
    if more.isEmpty then throw (IO.userError "truncated fixture")
    bytes := bytes ++ more
  return bytes

private def readArray {α : Type} (path : System.FilePath) (n count stride : Nat)
    (parse : Bytes → Option α) : IO (List α) := do
  unless 0 < n && n ≤ 50000 do throw (IO.userError "fixture row count outside 1..50000")
  IO.FS.withFile path .read fun handle => do
    let header := Cbor.head 4 count
    unless (← readExact handle header.size) == header do throw (IO.userError "fixture array header")
    let mut values := []
    for i in [:count] do
      let some item := parse (← readExact handle stride) | throw (IO.userError s!"invalid fixture item {i}")
      values := item :: values
    unless (← handle.read 1).isEmpty do throw (IO.userError "trailing fixture bytes")
    return values.reverse

private def width := 512
private def pointHeader := Cbor.head 2 width

/-- Exactly n singleton rows, each containing one ciphertext of two encoded points. -/
def matrix (path : System.FilePath) (n : Nat) : IO ShuffleTranscript.Rows := do
  let rowHeader := Cbor.head 4 1 ++ Cbor.head 4 2 ++ pointHeader
  let afterAlpha := rowHeader.size + width
  let betaStart := afterAlpha + pointHeader.size
  readArray path n n (betaStart + width) fun b =>
    if b.extract 0 rowHeader.size == rowHeader && b.extract afterAlpha betaStart == pointHeader then
      some [(b.extract rowHeader.size afterAlpha, b.extract betaStart (betaStart + width))]
    else none

/-- Exactly n+1 encoded generators in transcript order. -/
def generators (path : System.FilePath) (n : Nat) : IO (List Bytes) := do
  let stride := pointHeader.size + width
  readArray path n (n+1) stride fun b =>
    if b.extract 0 pointHeader.size == pointHeader then some (b.extract pointHeader.size stride) else none

end ShuffleScaleInput

open SafeVote SafeVote.Format2 SafeVote.Profile

private def say (s : String) : IO Unit := do
  IO.println s
  (← IO.getStdout).flush

private def pin (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "expected a 32-byte pin")

private def readProof (file : System.FilePath) (n : Nat) (mode : String) :
    IO (IO (Option ShuffleTransport.Chunk)) := do
  let handle ← IO.FS.Handle.mk file .read
  let index ← IO.mkRef 0
  let count := ShuffleTransport.chunkCount (ShuffleCapacity.proofBytes n 1)
  return do
    let i ← index.get
    let mut data ← handle.read ShuffleTransport.chunkBytes.toUSize
    if data.isEmpty then return none
    while data.size < ShuffleTransport.chunkBytes do
      let more ← handle.read (ShuffleTransport.chunkBytes - data.size).toUSize
      if more.isEmpty then break
      data := data ++ more
    index.set (i+1)
    if i+1 == count then
      if mode == "truncated" then return some ⟨i,data.extract 0 (data.size-1)⟩
      if mode == "changed" then
        let endByte := data.size-1
        data := data.set! endByte (data[endByte]! ^^^ 1)
    return some ⟨i,data⟩

private def refusal {α : Type} (label reason : String) (answer : Check α) : IO Unit := do
  match answer with
  | .ok _ => throw (IO.userError s!"{label}: accepted")
  | .error seen => unless seen == reason do throw (IO.userError s!"{label}: {seen}")

private def run (dir : System.FilePath) (n workers : Nat) (expected : String) : IO Unit := do
  let start ← IO.monoMsNow
  let load := fun name => IO.FS.readBinFile (dir / name)
  let pinned ← pin (← load "proof-root.bin")
  unless Hash.Sha256.Hex.encode pinned.val == expected do throw (IO.userError "unexpected fixture root")
  let c : ShuffleTranscript.Context := ⟨← pin (← load "code.bin"), ← pin (← load "root.bin"),
    ← pin (← load "unit.bin"),0,1,← pin (← load "input.bin"),← load "key.bin"⟩
  let file := dir / "proof.cbor"
  let prior ← ShuffleScaleInput.matrix (dir / "before.cbor") n
  let output ← ShuffleScaleInput.matrix (dir / "after.cbor") n
  let claimed ← ShuffleScaleInput.generators (dir / "bases.cbor") n
  let ready ← IO.monoMsNow
  say s!"n={n} workers={workers} proofBytes={ShuffleCapacity.proofBytes n 1} fixtureMs={ready-start}"
  let derived ← IO.ofExcept (ShuffleLarge.derive workers c n)
  let computed ← IO.monoMsNow
  IO.ofExcept (ShuffleLarge.compareBases derived claimed)
  let first :: _ := claimed | throw (IO.userError "missing chain base")
  refusal "substituted generator" "proof.shuffle" (ShuffleLarge.compareBases derived (claimed.set n first))
  say s!"generatorMs={computed-ready} compareMs={(← IO.monoMsNow)-computed} substituted=proof.shuffle"
  let parse := fun mode root => do
    let next ← readProof file n mode
    (ShuffleFile.readChecked n 1 root next workers).run
  let controls ← IO.monoMsNow
  refusal "truncated" "invalid-wire" (← parse "truncated" pinned)
  let wrong ← pin (pinned.val.set! 0 (pinned.val[0]! ^^^ 1))
  refusal "wrong root" "row.body-digest" (← parse "honest" wrong)
  say s!"truncated=invalid-wire wrongRoot=row.body-digest framingMs={(← IO.monoMsNow)-controls}"
  -- Reuse the exact derived bases. No generator list from disk can serve
  -- as a substitute for their derivation from c.
  for mode in ["honest","changed"] do
    let root ← if mode == "changed" then do
      let fresh ← IO.ofExcept (← (ShuffleTransport.fileRoot n 1 (← readProof file n mode)).run)
      unless fresh != pinned.val do throw (IO.userError "unchanged proof")
      pin fresh
    else pure pinned
    let begun ← IO.monoMsNow
    let body ← IO.ofExcept (← parse mode root)
    let verified ← IO.monoMsNow
    say s!"{mode} checkedFileMs={verified-begun}"
    let verdict := ShuffleLarge.verifyChecked c prior output body.val n 1 body.property workers (some derived)
    if mode == "changed" then refusal mode "proof.shuffle" verdict else IO.ofExcept verdict
    let outcome := if mode == "changed" then "proof.shuffle" else "accepted"
    say s!"{mode} result={outcome} equationMs={(← IO.monoMsNow)-verified}"

def main (args : List String) : IO Unit := do
  let [dir,size,jobs,root] := args | throw (IO.userError "expected DIR ROWS WORKERS PINNED_ROOT_HEX")
  let some n := size.toNat? | throw (IO.userError "invalid row count")
  let some w := jobs.toNat? | throw (IO.userError "invalid worker count")
  unless [955,50000].contains n && [1,8].contains w do
    throw (IO.userError "expected 955 or 50000 rows and 1 or 8 workers")
  run dir n w root
