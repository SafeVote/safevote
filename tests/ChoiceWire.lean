import SafeVote.Format2.ChoiceWire

/-! In-memory synthetic inputs only. Do not print choices or input bytes. -/
open SafeVote SafeVote.Cbor SafeVote.Format2 SafeVote.Format2.ChoiceWire SafeVote.Profile

private def amendment : Bytes := zeros 32
private def name := "sv2/private-choices/1"

private def row (id : String) (selected : List String) : Value :=
  .array [.text id, .array (selected.map Value.text)]

private def wire (rows : List Value) : Bytes :=
  encode (.array [.text name, .bytes amendment, .text "west", .array rows])

private def accepted (raw : Bytes) : IO Input := do
  match ChoiceWire.read raw with
  | .error _ => throw (IO.userError "refused a valid choice shape")
  | .ok x =>
    unless raw == ChoiceWire.codec.encode x do throw (IO.userError "choice encoding changed")
    return x

private def refused (raw : Bytes) (expected := "invalid-wire") : IO Unit := do
  match ChoiceWire.read raw with
  | .ok _ => throw (IO.userError "accepted invalid choice shape")
  | .error code => unless code == expected do throw (IO.userError "wrong choice refusal")

def main : IO Unit := do
  -- Independent literal CBOR, including an abstention and reversed option order.
  let sample := (⟨#[0x84,0x75]⟩ : Bytes) ++ name.toUTF8 ++ ⟨#[0x58,0x20]⟩ ++
    amendment ++ ⟨#[0x64]⟩ ++ "west".toUTF8 ++ ⟨#[0x82,0x82,0x61,0x62,0x82,0x61,0x79,
      0x61,0x78,0x82,0x61,0x61,0x80]⟩
  let x ← accepted sample
  unless x.amendment.val == amendment && x.styleId.val == "west" &&
      x.choices.map (fun c => (c.1.val, c.2.map Subtype.val)) == [("b",["y","x"]),("a",[])] do
    throw (IO.userError "choice order or identity changed")
  -- The mapping layer handles duplicate and unknown names. The codec must
  -- not silently sort, discard or merge any selections on its behalf.
  let repeated ← accepted (wire [row "city" ["a","a"],row "city" []])
  unless repeated.count == 2 && repeated.contests.val.length == 2 do
    throw (IO.userError "choice names were coalesced")
  let token := String.ofList (List.replicate 64 'X')
  let many := row token (List.replicate 1024 token)
  let large ← accepted (wire (many :: many :: List.replicate 254 (row token [])))
  unless large.count == 2048 && large.contests.val.length == 256 do
    throw (IO.userError "choice caps changed")
  refused (wire [many,many,row "extra" ["x"]]) "limits.exceeded"
  refused (zeros (maxBytes + 1)) "limits.exceeded"
  refused (wire [])
  refused (wire (List.replicate 257 (row "city" [])))
  refused (wire [row "city" (List.replicate 1025 "x")])
  refused (wire [row "" []])
  refused (wire [row "city" ["bad/token"]])
  refused (wire [row "city" [token ++ "x"]])
  refused (wire [.array [.text "city", .array [.uint 1]]])
  refused (wire [.array [.text "city", .array [], .uint 0]])
  let rows := Value.array [row "city" ["x"]]
  for fields in [[Value.text "sv2/private-choices/2", .bytes amendment, .text "west", rows],
      [.text name, .bytes (zeros 31), .text "west", rows],
      [.text name, .bytes (zeros 33), .text "west", rows],
      [.text name, .bytes amendment, .text "bad style", rows],
      [.text name, .bytes amendment, .text "west", rows, .uint 0]] do
    refused (encode (.array fields))
  refused (sample.extract 0 (sample.size - 1))
  refused (sample.push 0)
  refused (⟨#[0x98,4]⟩ ++ sample.extract 1 sample.size)
  IO.println "Named draft choices passed canonical encoding, order and bound checks."
