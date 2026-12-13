import SafeVote.Format2.CurveShuffle

/-! Exercise the native P-384 shuffle candidate on the independent two-row fixture.
    The external pin names the honest proof. The changed proof has its own valid
    transport commitment and changes a single response in the same transcript. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "expected a 32-byte digest")

private def array (b : Bytes) : IO (List Cbor.Value) := do
  let .ok (.array xs) := Cbor.decode ⟨4, 1024⟩ b | throw (IO.userError "invalid fixture array")
  unless Cbor.encode (.array xs) == b do throw (IO.userError "noncanonical fixture array")
  return xs

private def matrix (b : Bytes) : IO ShuffleTranscript.Rows := do
  let rows ← array b
  unless rows.length == 2 do throw (IO.userError "expected two matrix rows")
  rows.mapM fun row => do
    let .array [.array [.bytes a, .bytes z]] := row | throw (IO.userError "expected one ciphertext")
    unless a.size == 49 && z.size == 49 do throw (IO.userError "unexpected ciphertext point width")
    return [(a,z)]

private def refusal {α : Type} (label expected : String) (result : Check α) : IO Unit := do
  match result with
  | .error got => unless expected == got do throw (IO.userError s!"{label}: expected {expected}, got {got}")
  | .ok _ => throw (IO.userError s!"{label}: unexpected acceptance")

private def run (dir : System.FilePath) (pinHex : String) (measure : Bool) : IO Unit := do
  let load := fun name => IO.FS.readBinFile (dir / name)
  let root ← digest (← load "proof-root.bin")
  unless Hash.Sha256.Hex.encode root.val == pinHex do throw (IO.userError "proof root differs from pin")
  let key ← load "key.bin"
  unless key.size == 49 do throw (IO.userError "unexpected public key width")
  let c : ShuffleTranscript.Context := ⟨← digest (← load "code.bin"), ← digest (← load "root.bin"),
    ← digest (← load "unit.bin"), 0, 1, ← digest (← load "input.bin"), key⟩
  let dst := "SV2-V01-with-P384_XMD:SHA-384_SSWU_RO_".toUTF8
  let prior ← matrix (← load "before.cbor")
  let next ← matrix (← load "after.cbor")
  let [.bytes first,.bytes second,.bytes last] ← array (← load "bases.cbor")
    | throw (IO.userError "expected three claimed bases")
  let claimed := [first, second, last]
  unless claimed.all (·.size == 49) && first != last do throw (IO.userError "unexpected claimed bases")
  let raw ← load "proof.cbor"
  let changed ← load "changed.cbor"
  let repinned ← digest (← load "changed-root.bin")
  unless raw.size == 660 && changed.size == raw.size && repinned.val != root.val do
    throw (IO.userError "unexpected proof size or unchanged pin")
  let parse := fun pin bytes => CurveShuffle.readProof 2 1 pin [⟨0, bytes⟩]

  let start ← IO.monoMsNow
  let bases ← IO.ofExcept (CurveShuffle.derive dst c 2)
  let derived ← IO.monoMsNow
  IO.ofExcept (CurveShuffle.compareBases bases claimed)
  let compared ← IO.monoMsNow
  let proof ← IO.ofExcept (parse root raw)
  let parsed ← IO.monoMsNow
  IO.ofExcept (CurveShuffle.verifyChecked dst c prior next 2 1 bases proof)
  let checked ← IO.monoMsNow
  if measure then
    IO.println s!"generatorMs={derived-start} compareMs={compared-derived} readMs={parsed-compared} equationMs={checked-parsed}"

  refusal "substituted last base" "proof.shuffle" (CurveShuffle.compareBases bases [first, second, first])
  refusal "truncated proof" "invalid-wire" (parse root (raw.extract 0 (raw.size-1)))
  refusal "wrong proof root" "row.body-digest" (parse repinned raw)
  let alternate ← IO.ofExcept (parse repinned changed)
  let [u,v] := proof.val.permuted | throw (IO.userError "expected two final responses")
  let altered := fixed 48 ((num v + 1) % P384.suite.q)
  unless changed == ShuffleProof.encode {proof.val with permuted := [u,altered]} do
    throw (IO.userError "changed proof must increment only the last response modulo the P-384 order")
  refusal "changed final response" "proof.shuffle" (CurveShuffle.verifyChecked dst c prior next 2 1 bases alternate)
  let chunks : List ShuffleTransport.Chunk := [⟨0,raw⟩]
  let verify := CurveShuffle.verify dst c prior next claimed
  IO.ofExcept (verify root chunks)
  refusal "changed proof" "proof.shuffle" (verify repinned [⟨0,changed⟩])
  refusal "extra chunk" "invalid-wire" (verify root [⟨0,raw⟩,⟨1,.empty⟩])
  refusal "misindexed chunk" "invalid-wire" (verify root [⟨1,raw⟩])
  refusal "different tag" "proof.shuffle" (CurveShuffle.verify (dst.push 0) c prior next claimed root chunks)
  refusal "different stage input" "proof.shuffle"
    (CurveShuffle.verify dst {c with input := c.root} prior next claimed root chunks)
  refusal "identity key" "proof.shuffle"
    (CurveShuffle.verify dst {c with key := zeros 49} prior next claimed root chunks)
  refusal "zero mixer" "proof.shuffle"
    (CurveShuffle.verify dst {c with mixer := 0} prior next claimed root chunks)
  let [[(a,b)], [(other,z)]] := next | throw (IO.userError "unexpected output matrix dimensions")
  unless a != other do throw (IO.userError "need distinct ciphertexts for changed output control")
  refusal "changed output" "proof.shuffle"
    (CurveShuffle.verify dst c prior [[(other,b)],[(other,z)]] claimed root chunks)
  refusal "oversized key" "suite.element"
    (CurveShuffle.verify dst {c with key := key.push 0} prior next claimed root chunks)
  refusal "oversized coordinate" "suite.element"
    (CurveShuffle.verify dst c prior [[(a,b.push 0)],[(other,z)]] claimed root chunks)
  let tooWide := [List.replicate 257 (a,b)]
  let tooMany := List.replicate 65 [(a,b)]
  refusal "width limit" "limits.exceeded" (CurveShuffle.verify dst c tooWide tooWide claimed root chunks)
  refusal "row limit" "limits.exceeded" (CurveShuffle.verify dst c tooMany tooMany claimed root chunks)
  IO.println "P-384 shuffle accepted. Proof, generator, transcript, framing and capacity controls passed."

def main (args : List String) : IO Unit := do
  match args with
  | [dir,pin] => run dir pin false
  | [dir,pin,"--measure"] => run dir pin true
  | _ => throw (IO.userError "expected DIR PINNED_ROOT_HEX [--measure]")
