import SafeVote.Format2.CurveWriteIn

/-! Frozen 48-byte rehearsal for reversible P-384 write-in words. Pass
    `--measure` to time one encode and, upon acceptance, one decode per case. -/

open SafeVote.Profile
open SafeVote.Format2.CurveWriteIn (encode decode encodeWord)

private structure WriteInVector where
  name : String
  text : String
  bytes : Nat
  accepted : Bool

private def vectors : List WriteInVector :=
  let edge := String.ofList (List.replicate 46 'A') ++ "É"
  [⟨"empty", "", 0, true⟩, ⟨"multilingual", "Zoë García 李", 16, true⟩,
   ⟨"byte-limit", edge, 48, true⟩, ⟨"over-limit", edge ++ "X", 49, false⟩]

@[noinline] private def evaluate {α : Type} (f : Unit → α) : IO α := pure (f ())

private def runCall {α : Type} (measure : Bool) (f : Unit → α) : IO (α × Nat) := do
  if !measure then return (f (), 0)
  let start ← IO.monoNanosNow
  let result ← evaluate f
  let stop ← IO.monoNanosNow
  return (result, stop - start)

private def runVector (measure : Bool) (v : WriteInVector) : IO Unit := do
  unless v.text.utf8ByteSize == v.bytes do throw (IO.userError s!"{v.name}: wrong input length")
  let (result, encNs) ← runCall measure fun () => encode 48 v.text
  match result with
  | none =>
    if v.accepted then throw (IO.userError s!"{v.name}: unexpected encode refusal")
    if measure then
      IO.println s!"case={v.name} bytes={v.bytes} result=refused retries=0 encodeNs={encNs} decodeNs=skipped"
  | some points =>
    unless v.accepted && points.length == 24 && points.all (·.size == 49) do
      throw (IO.userError s!"{v.name}: unexpected acceptance or point layout")
    let (recovered, decNs) ← runCall measure fun () => decode 48 points
    unless recovered.map String.toUTF8 == some v.text.toUTF8 do
      throw (IO.userError s!"{v.name}: recovered UTF-8 differs from input")
    if measure then
      IO.println s!"case={v.name} bytes={v.bytes} result=accepted points=24 retries=0 encodeNs={encNs} decodeNs={decNs}"

private def controls : IO Unit := do
  let odd := [encodeWord 0x4142, encodeWord 0x4300]
  unless encode 3 "ABC" == some odd && decode 3 odd == some "ABC" do
    throw (IO.userError "odd limit must encode two big-endian words with one zero pad byte")
  unless (encode 3 "ABCD").isNone && (encode 2 "A\n").isNone do
    throw (IO.userError "expected encoder to refuse over-limit text and controls")

  let malformed := (ByteArray.empty.push 4) ++ zeros 48
  let suite := P384.suite
  let outside := suite.encode (suite.power suite.g 65536)
  for (name, limit, points) in [
      ("missing point", 3, odd.take 1),
      ("extra point", 3, odd ++ [encodeWord 0]),
      ("nonzero odd pad", 3, [encodeWord 0x4142, encodeWord 0x4344]),
      ("malformed point", 2, [malformed]),
      ("invalid UTF-8", 2, [encodeWord 0x8000]),
      ("nonzero after padding", 4, [encodeWord 0x4100, encodeWord 0x4200]),
      ("control character", 2, [encodeWord 0x410a]),
      ("point beyond 16-bit range", 2, [outside])] do
    unless (decode limit points).isNone do throw (IO.userError s!"unexpected acceptance: {name}")

def main (args : List String) : IO Unit := do
  let measure ← match args with
    | [] => pure false
    | ["--measure"] => pure true
    | _ => throw (IO.userError "expected optional --measure")
  for v in vectors do runVector measure v
  controls
  IO.println "Verified four 48-byte-limit cases, the odd-length encoding and malformed inputs."
