import SafeVote.Format2.BallotPart

/-! Synthetic CBOR framing tests. The byte strings intentionally do not
    represent valid group elements or cryptographic proofs. -/
open SafeVote SafeVote.Format2 SafeVote.Cbor

private def mayor : ContestShape := ⟨Token.of "mayor", 2, 1, 1, false, 0⟩
private def council : ContestShape := ⟨Token.of "council", 1, 2, 1, true, 2⟩
private def style : BallotStyle :=
  ⟨Token.of "west", [mayor, council], by decide⟩
private def pair : Value := .array [.bytes ⟨#[1]⟩, .bytes ⟨#[2]⟩]
private def proof (n : Nat) : Value := .array (List.replicate n pair)
private def row (s : ContestShape) (columns proofs : Nat) (limit text : Value) : Value :=
  .array [.text s.id.val, .array (List.replicate columns pair),
    .array (List.replicate proofs (proof (s.bound + 1))), limit, text]
private def noneField : Value := .array []
private def limitField : Value := .array [proof 2]
private def textField : Value := .array [.array [pair, pair]]
private def a := encode (row mayor 2 2 limitField noneField)
private def b := encode (row council 1 1 noneField textField)
private def digest (x : ByteArray) : Digest := ⟨Profile.sha x, Log.sha_size x⟩
private def header (first second : ByteArray) : BallotHeader :=
  ⟨digest a, digest b, 0, 1, style.id,
   ⟨[(mayor.id, digest first), (council.id, digest second)], by simp [headerLimit]⟩,
   ⟨.empty, by decide⟩⟩

private def expect (h : BallotHeader) (bs : List ByteArray) (code : String) : IO Unit := do
  let actual := match BallotPart.check style h bs with
    | .ok _ => "ok"
    | .error e => e
  unless actual == code do throw (IO.userError s!"expected {code}, got {actual}")

-- Separate §3.2 example. H_A = 02 × 32, ["public", 03 × 32],
-- credentialId = 04 × 32, revision 42 and style "west".
def ballotInputHex : String := String.join [
  "7376322f62616c6c6f740085582002020202020202020202020202020202020202020202020202020202020202028266",
  "7075626c6963582003030303030303030303030303030303030303030303030303030303030303035820040404040404",
  "0404040404040404040404040404040404040404040404040404182a6477657374"]

def ballotDigest : String := "e59f371ca82899cd611aecf87dab799dc5b5f0ba74f7c2198b7fcee94ce72aa3"

private def repeated (n : UInt8) : Digest := ⟨⟨Array.replicate 32 n⟩, by change (Array.replicate 32 n).size = 32; simp⟩

private def bindingExample : IO Unit := do
  let h := {header a b with handle := repeated 3, credentialId := repeated 4, revision := 42}
  let ctx := BallotHeader.binding (repeated 2) h
  unless Hash.Sha256.Hex.encode ctx.input == ballotInputHex &&
      Hash.Sha256.Hex.encode ctx.digest.val == ballotDigest do
    throw (IO.userError "wrong public ballot binding")
  for changed in [{ctx with handle := repeated 4}, {ctx with amendment := repeated 5},
      {ctx with credentialId := repeated 5}, {ctx with revision := 43},
      {ctx with styleId := .of "east"}] do
    unless changed.input != ctx.input do throw (IO.userError "omitted binding field")
  let after := {h with parts := (header b a).parts, signature := ⟨⟨#[1]⟩, by decide⟩}
  unless (BallotHeader.binding (repeated 2) after).input == ctx.input do
    throw (IO.userError "circular dependency on a sealed ballot")

def main : IO Unit := do
  bindingExample
  let h := header a b
  expect h [a, b] "ok"
  expect { h with styleId := Token.of "east" } [a, b] "ballot.style"
  expect { h with parts := ⟨[(council.id, digest b), (mayor.id, digest a)], by decide⟩ }
    [b, a] "ballot.style"
  expect { h with parts := ⟨[(mayor.id, digest a), (mayor.id, digest a)], by decide⟩ }
    [a, a] "ballot.style"
  expect { h with parts := ⟨[(mayor.id, digest a)], by decide⟩ } [a] "ballot.style"
  expect h [a] "row.missing"
  expect h [a,b,b] "ballot.part"
  expect h [b,a] "ballot.part"
  expect (header b a) [b,a] "ballot.part"
  let trailing := a.push 0
  expect (header trailing b) [trailing, b] "encoding.trailing"
  for (v, code) in [
      (row mayor 1 1 limitField noneField, "ballot.column-count"),
      (row mayor 2 1 limitField noneField, "ballot.shape"),
      (row mayor 2 2 (.array [proof 1]) noneField, "ballot.shape"),
      (row mayor 2 2 noneField noneField, "ballot.shape"),
      (row mayor 2 2 limitField textField, "ballot.shape"),
      (.array [.text "mayor"], "encoding.shape"),
      (.array [.text "mayor", .array [pair,pair], .array [proof 2,proof 3],
        limitField, noneField], "ballot.shape")] do
    let bad := encode v
    expect (header bad b) [bad,b] code
  for v in [row council 1 1 limitField textField, row council 1 1 noneField noneField,
      row council 1 1 noneField (.array [.array [pair]])] do
    let bad := encode v
    expect (header a bad) [a,bad] "ballot.shape"
  let huge := ByteArray.mk (Array.replicate (BallotPart.maxBytes + 1) 0)
  expect h [huge,b] "row.oversize"
  -- A small canonical array expands into 65,536 Values if the guard is lost.
  let dense := Cbor.writeHead .empty 4 65536 ++ Profile.zeros 65536
  expect h [dense,b] "ballot.part"
  expect (header dense b) [dense,b] "limits.exceeded"
  let nested := Cbor.writeHead .empty 4 1 ++ dense
  expect (header nested b) [nested,b] "limits.exceeded"
  IO.println "Format 2 part binding passed ordered, ranked, limit and write-in cases."
