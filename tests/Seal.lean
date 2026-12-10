import SafeVote.Box.Seal

/-! A fixed synthetic ballot for the reference Lean browser interface.
    Reads only public example files. The descending scalars exercise wraparound
    in the contest proof. They are predictable and only for this test. -/

open Lean SafeVote.Box SafeVote.Box.Seal SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

private def draws (start width : Nat) : ContestCoins :=
  ⟨(List.range width).map fun j =>
    let n := q - (start + 4 * j)
    ⟨n, n-1, ⟨n-2, n-3⟩⟩, q - (start + 4 * width)⟩

private def accept (test : Check α) : IO α :=
  match test with
  | .ok a => pure a
  | .error code => throw (IO.userError code)

private def reject (code : String) (test : Check Json) : IO Unit := do
  match test with
  | .error actual => unless code == actual do throw (IO.userError actual)
  | .ok _ => throw (IO.userError s!"accepted a case expected to fail with {code}")

def main (args : List String) : IO Unit := do
  let record ← IO.FS.lines "examples/box-1/record.ndjson"
  let pin ← IO.FS.readFile "examples/box-1/fingerprint.txt"
  let .arr #[.str "sv-box-1", config] ← accept (Json.parse record[0]!)
    | throw (IO.userError "missing example header")
  let .arr #[.str "key", key] ← accept (Json.parse record[1]!)
    | throw (IO.userError "missing example voter")
  let pin := Json.str pin.trimAscii.toString
  let trust := Json.arr #[pin, config]
  let e ← accept (fromTrust trust)
  let voter ← accept (rsa key)
  let first := draws 1 4
  let second := draws 18 3
  let coins := [first, second]
  let marks := [1, 2]
  let makeBody := bodyUsing e (.standard e.key) voter
  reject "invalid-ballot-shape" (makeBody 0 marks coins)
  reject "invalid-ballot-shape" (makeBody (2^32) marks coins)
  reject "invalid-ballot-shape" (bodyUsing e (.standard e.key) ByteArray.empty 1 marks coins)
  reject "missing-choice" (makeBody 1 [1] coins)
  reject "missing-choice" (makeBody 1 [4, 2] coins)
  reject "invalid-randomness" (makeBody 1 marks [first])
  reject "invalid-randomness" (makeBody 1 marks [second, first])
  reject "invalid-randomness" (makeBody 1 marks [{ first with witness := 0 }, second])
  reject "invalid-randomness" (makeBody 1 marks [{ first with witness := q }, second])
  for coin in ([⟨0,1,⟨2,3⟩⟩, ⟨1,q,⟨2,3⟩⟩, ⟨1,2,⟨0,3⟩⟩, ⟨1,2,⟨3,q⟩⟩] : List SelectionCoins) do
    let bad := { first with selections := coin :: first.selections.tail }
    reject "invalid-randomness" (makeBody 1 marks [bad, second])
  let unsigned ← accept (makeBody (2^32 - 1) marks coins)
  -- The browser boundary consumes exactly the expected draws, never returns
  -- them, and never accepts configuration bytes under a different pin.
  let scalars := (List.range 30).map fun i => hex (scalar (q - (i + 1)))
  let packet := fun (source : Json) (values : List Json) =>
    (Json.arr #[.str "safevote-1", .str "box-seal", source,
      .arr #[key, .str "4294967295", .arr #[.str "1", .str "2"], .arr values.toArray]]).compress.toUTF8
  let expected := Json.mkObj [("check", .str "box-seal"), ("electionPin", pin), ("body", unsigned)]
  let input := packet trust scalars
  unless (← accept (request input)).compress == expected.compress do
    throw (IO.userError "unexpected browser seal result")
  reject "invalid-randomness" (request (packet trust scalars.tail))
  reject "invalid-randomness" (request (packet trust (hex (scalar 1) :: scalars)))
  reject "election-pin-mismatch" (request (packet (.arr #[hex (zeros 32), config]) scalars))
  reject "noncanonical-record" (request (input.push 10))
  reject "request-limit" (request (zeros (maxBytes + 1)))
  let check := fun (source draft : Json) =>
    (Json.arr #[.str "safevote-1", .str "box-check-body", source, draft]).compress.toUTF8
  let raw := check trust unsigned
  let checked ← accept (checkBodyRequest raw)
  let .arr #[_, _, .arr cs] := unsigned | throw (IO.userError "wrong draft shape")
  let wrongRevision := Json.arr #[key, .str "1", .arr cs]
  let badContest := Json.arr #[.arr #[], .arr #[]]
  reject "invalid-selection-proof" (checkBodyRequest (check trust wrongRevision))
  reject "wrong-contest-size" (checkBodyRequest (check trust
    (.arr #[key, .str "1", .arr (cs.set! 0 badContest)])))
  reject "invalid-ballot-shape" (checkBodyRequest (check trust (.arr #[key, .str "0", .arr cs])))
  reject "election-pin-mismatch" (checkBodyRequest (check (.arr #[hex (zeros 32), config]) unsigned))
  reject "invalid-wire" (checkBodyRequest input)
  reject "noncanonical-record" (checkBodyRequest (raw.push 10))
  reject "request-limit" (checkBodyRequest (zeros (maxBytes + 1)))
  unless checkBodyResponse raw == SafeVote.Wire.render (.ok checked) do
    throw (IO.userError "unexpected browser check result")
  let firstNonces := first.selections.map (·.nonce)
  let secondNonces := second.selections.map (·.nonce)
  let openings := [firstNonces, secondNonces]
  let openPacket := fun (source draft : Json) =>
    let encoded := openings.map fun row => Json.arr (row.map (fun n => hex (scalar n))).toArray
    (Json.arr #[.str "safevote-1", .str "box-challenge", source,
      .arr #[draft, .arr #[.str "1", .str "2"], .arr encoded.toArray]]).compress.toUTF8
  let opened := openPacket trust unsigned
  let success := Json.mkObj [("check", .str "box-challenge"), ("electionPin", pin)]
  unless challengeResponse opened == SafeVote.Wire.render (.ok success) do
    throw (IO.userError "unexpected opening result")
  let mismatch := fun (choices : List Nat) (rows : List (List Nat)) =>
    reject "opening-mismatch" ((challenge e unsigned choices rows).map fun _ => Json.null)
  mismatch [1, 0] openings
  mismatch [1, 3] openings
  mismatch [1] openings
  mismatch marks [firstNonces]
  mismatch marks [firstNonces, secondNonces ++ [1]]
  mismatch marks [firstNonces.set 0 0, secondNonces]
  mismatch marks [firstNonces.set 0 q, secondNonces]
  mismatch marks [firstNonces.set 0 (q - 5), secondNonces]
  reject "invalid-selection-proof" (challengeRequest (openPacket trust wrongRevision))
  reject "election-pin-mismatch" (challengeRequest (openPacket (.arr #[hex (zeros 32), config]) unsigned))
  reject "noncanonical-record" (challengeRequest (opened.push 10))
  reject "request-limit" (challengeRequest (zeros (maxBytes + 1)))
  IO.println unsigned.compress
  if args == ["with-check"] || args == ["with-profile"] then IO.println (checkBodyResponse raw)
  if args == ["with-profile"] then
    IO.println (String.fromUTF8! opened)
    IO.println (challengeResponse opened)
