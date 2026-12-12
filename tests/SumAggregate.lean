import SafeVote.Format2.SumAggregate

/-! Synthetic §10.1 column products for the two current ballots in multi.txt.
    The fixture also includes a superseded West ballot. Selection and signature
    checks belong to the audit. Here we supply the desired parts explicitly. -/

open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def city : ContestShape := ⟨.of "city", 2, 1, 1, false, 0⟩

private def refused (result : Check (List Cipher)) (expected : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {expected}")
  | .error code => unless code == expected do throw (IO.userError s!"expected {expected}, got {code}")

-- Independent Python calculation: read each pair of 512-byte integers from
-- the CBOR columns, multiply down each column modulo the p in eg-context.json,
-- hash the four 512-byte big-endian results in A0, B0, A1, B1 order.
private def check (parts : List Bytes) (expected : String) : IO Unit := do
  match SumAggregate.aggregate city parts with
  | .error code => throw (IO.userError code)
  | .ok result =>
    unless result.length == city.columns &&
        Hash.Sha256.Hex.encode (sha (join (result.map Cipher.bytes))) == expected do
      throw (IO.userError "wrong encrypted column product")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/multi.txt"
  let part : Nat → IO Bytes := fun i => do
    let some line := lines[i]? | throw (IO.userError "missing part")
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
  let west ← part 26
  let east ← part 36
  check [west] "3e00c0b7ca1da4e0f72513299e61b6b6b4f47ad2ab970e025ceaedf6a79ea786"
  check [east] "656e353b9f05a0f56d42ba2df881be344bbe2e989e2dcc87cc48fb88c6513ca3"
  let both := "c15ece585eb565483b3812d9c8c0e22e2b7c58fa9ed7d4c9b02cf064bb942d55"
  check [west,east] both
  check [east,west] both
  refused (SumAggregate.aggregate city []) "tally.group"
  refused (SumAggregate.aggregate {city with id := .of "park"} [west]) "ballot.part"
  refused (SumAggregate.aggregate {city with columns := 1} [west]) "ballot.column-count"
  let withSlot := {city with textCiphertexts := 1}
  refused (SumAggregate.aggregate withSlot [west]) "ballot.shape"
  let .ok (.array [name, .array [a,b], proofs, limit, text]) :=
    Cbor.decode ⟨16, BallotPart.maxBytes⟩ east | throw (IO.userError "fixture shape")
  let withText := fun cell => Cbor.encode (.array [name, .array [a,b], proofs, limit, .array [.array [cell]]])
  -- The same mark ciphertexts contribute exactly the same product, independently
  -- of which valid ciphertext occupies the text slot. Both coordinates are checked.
  let expected ← IO.ofExcept (SumAggregate.aggregate city [east])
  for cell in [a, b, ContestProof.pair (point g) (point 1)] do
    let actual ← IO.ofExcept (SumAggregate.aggregate withSlot [withText cell])
    unless actual.map Cipher.bytes == expected.map Cipher.bytes do
      throw (IO.userError "text changed the mark column products")
  refused (SumAggregate.aggregate withSlot [withText (ContestProof.pair (point 1) (point g))])
    "ballot.shape"
  for invalid in [point (p - 1), zeros 511] do
    for cell in [ContestProof.pair invalid (point g), ContestProof.pair (point g) invalid] do
      refused (SumAggregate.aggregate withSlot [withText cell]) "suite.element"
  let changed := fun columns => Cbor.encode (.array [name, .array columns, proofs, limit, text])
  for columns in [[a], [a,b,a]] do
    refused (SumAggregate.aggregate city [west,changed columns]) "ballot.column-count"
  -- No admission witness is supplied. Check each coordinate independently,
  -- including the in-range nonmember p - 1 after a valid part.
  for bad in [point 0, point (p - 1), zeros 511] do
    refused (SumAggregate.aggregate city [west,changed [a, ContestProof.pair bad (point g)]])
      "suite.element"
    refused (SumAggregate.aggregate city [west,changed [a, ContestProof.pair (point g) bad]])
      "suite.element"
  refused (SumAggregate.aggregate city [changed [ContestProof.pair (point 1) (point g), b]])
    "ballot.shape"
  IO.println "Encrypted group products matched independent columns and rejected malformed parts."
