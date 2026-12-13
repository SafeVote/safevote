import SafeVote.Format2.ContestProof

/-! Only for tests/generate-views.ts. The synthetic ballots have
    distinct, deliberately public seeds. Never use these draws for voting. -/
open SafeVote SafeVote.Profile SafeVote.Format2

/-- One open slot with a two-byte integer chunk. Its nonce uses the final mark
    column and chunk zero, with the same public test seed as the mark proofs. -/
private def withText (ctx : Nonce.Context) (shape : ContestShape) (key text : Nat)
    (raw : ByteArray) : IO ByteArray := do
  let some nonce := Nonce.prepare? .int4096 ctx (.text (shape.columns - 1).toUInt64 0)
    | throw (IO.userError "invalid test text nonce")
  let r := Nonce.Scalar.val nonce
  let cipher := ContestProof.ciphertext ⟨power g r, mul (power key r) (power g text)⟩
  let .ok (.array [id, columns, proofs, limit, .array []]) :=
    Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw | throw (IO.userError "invalid test marks")
  let full := Cbor.Value.array [id, columns, proofs, limit, .array [.array [cipher]]]
  match BallotPart.inspect {shape with textCiphertexts := 1} full with
  | .ok () => return Cbor.encode full
  | .error reason => throw (IO.userError reason)

private def part (name : Cbor.Token) (hex : String) (draw : UInt8) (marks : List Nat)
    (secret : Nat := 7) (limit : Nat := 1) (text : Option Nat := none) : IO Unit := do
  let some b := Hash.Sha256.Hex.decode? hex | throw (IO.userError "invalid digest")
  if h : b.size = 32 then
    let shape : ContestShape := ⟨name, marks.length, 1, limit, false, 0⟩
    let seed : Nonce.Seed := ⟨⟨Array.replicate 32 draw⟩, by simp [ByteArray.size]⟩
    match ContestProof.sealPart shape ContestRandomness.profileBudget ⟨b,h⟩ (power g secret) seed marks with
    | .ok raw =>
      let encoded ← match text with
        | none => pure raw
        | some value => withText ⟨seed, ⟨b,h⟩, name⟩ shape (power g secret) value raw
      IO.println (Hash.Sha256.Hex.encode encoded)
    | .error reason => throw (IO.userError reason)
  else throw (IO.userError "incorrect digest length")

def main (args : List String) : IO Unit := do
  if let ["--curve-row-integer", ballot] := args then
    part (.of "city") ballot 1 [1,0] 1
    return
  if let ["--county-history", named, written] := args then
    part (.of "city") named 1 [1,0,0,0] (text := some 0)
    part (.of "city") written 2 [0,0,0,1] (text := some 0x4100)
    return
  if let ["--mixed-units", bothA, bothB, cityOnly, libraryOnly] := args then
    part (.of "city") bothA 1 [1,0]
    part (.of "library") bothA 2 [0,1]
    part (.of "city") bothB 3 [0,1]
    part (.of "library") bothB 4 [1,0]
    part (.of "city") cityOnly 5 [1,0]
    part (.of "library") libraryOnly 6 [0,1]
    return
  if let ["--open-write-in", west, replacement, east] := args then
    part (.of "city") west 1 [1,0,0] (text := some 0)
    part (.of "city") replacement 2 [0,0,1] (text := some 0x4100)
    part (.of "city") east 3 [1,0,0] (text := some 0)
    return
  if let ["--populated-count", n, hash] := args then
    let some count := n.toNat? | throw (IO.userError "invalid contest count")
    unless count == 1 || count == 8 do throw (IO.userError "expected 1 or 8 contests")
    for i in [:count] do
      let name := "measure-" ++ toString (i + 1)
      if valid : Cbor.isToken name then
        part ⟨name, valid⟩ hash 1 (if i % 2 == 0 then [1,0] else [0,1])
      else throw (IO.userError "invalid synthetic contest id")
    return
  if let "--joined" :: hashes := args then
    unless hashes.length == 2 || hashes.length == 3 do
      throw (IO.userError "expected two returns and an optional replacement")
    for hash in hashes, i in [:hashes.length] do
      part (.of "city") hash (i + 1).toUInt8 (if i % 2 == 0 then [1,0] else [0,1])
    let some west := hashes.head? | throw (IO.userError "missing first ballot")
    part (.of "library") west 4 [1]
    return
  if let ["--vote-for-two", ballot] := args then
    part (.of "city") ballot 1 [1,0,1] (limit := 2)
    return
  if let "--capacity" :: columns :: allowed :: hashes := args then
    let some width := columns.toNat? | throw (IO.userError "invalid width")
    let some limit := allowed.toNat? | throw (IO.userError "invalid mark limit")
    unless 1 ≤ width && width ≤ 1024 && 1 ≤ limit && limit < 2^64 &&
        1 ≤ hashes.length && hashes.length ≤ 64 do
      throw (IO.userError "capacity fixture out of range")
    for hash in hashes, i in [:hashes.length] do
      let marks := (List.range width).map fun j => if i % 2 == 0 && j < limit then 1 else 0
      part (.of "city") hash (i + 1).toUInt8 marks (limit := limit)
    return
  if let "--blank-column" :: hashes := args then
    unless hashes.length == 2 || hashes.length == 3 do
      throw (IO.userError "expected two returns and an optional replacement")
    for hash in hashes, i in [:hashes.length] do
      let marks := if i == 0 then [0,0,1] else if i == 1 then [0,0,0] else [1,1,0]
      part (.of "city") hash (i + 1).toUInt8 marks (limit := 2)
    return
  if let "--two-marks" :: hashes := args then
    unless hashes.length == 2 || hashes.length == 3 do
      throw (IO.userError "two-mark rule fixture needs two or three ballots")
    for hash in hashes, i in [:hashes.length] do
      part (.of "city") hash (i + 1).toUInt8 (if i % 2 == 0 then [1,1] else [0,0]) (limit := 2)
    return
  if args.head? == some "--scale" || args.head? == some "--scale-key" then
    let hashes := args.drop 1
    let secret := if args.head? == some "--scale-key" then 8 else 7
    unless 1 ≤ hashes.length && hashes.length ≤ 64 do
      throw (IO.userError "expected 1 to 64 ballot hashes")
    for hash in hashes, i in [:hashes.length] do
      part (.of "city") hash (i + 1).toUInt8 (if i % 2 == 0 then [1,0] else [0,1]) secret
    return
  let districts := args.head? == some "--districts"
  let first :: second :: rest := (if districts then args.drop 1 else args)
    | throw (IO.userError "expected two or three ballot hashes")
  let third ← match rest with
    | [] => pure second
    | [third] => pure third
    | _ => throw (IO.userError "expected two or three ballot hashes")
  part (.of "city") first 1 [1,0]
  part (.of "city") second 2 [0,1]
  part (.of "city") third 3 [1,0]
  if districts then
    part (.of "library") first 1 [0,1]
    part (.of "library") second 2 [1,0]
