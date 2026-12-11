import SafeVote.Format2.WriteInChunks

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

private def hex (s : String) : IO ByteArray := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "bad hex vector")
  return b

private def pin (s : String) : IO Digest := do
  let b ← hex s
  if h : b.size = 32 then return ⟨b, h⟩ else throw (IO.userError "bad digest vector")

-- Independent canonical CBOR and SHA-256 for a structural ballot part. One
-- option, two slots, five UTF-8 bytes each (three 16-bit words per slot).
-- The first ciphertext in each slot is identical to exercise positional
-- ownership. The short byte strings are markers, not subgroup elements.
private def writeInVectors : IO Unit := do
  let common := "8567636f756e63696c83824101410282410141028241014102838282410141028241014102828241014102824101410282824101410282410141028081"
  let firstFive := "82411041118241204121824130413182411041118241404141"
  let raw ← hex (common ++ "86" ++ firstFive ++ "8241504151")
  let h ← pin "0534d824696d3f17c613c411391300d04843c4d33b05d9b4782d259d6a0b276a"
  let layout : WriteInChunks.Layout := ⟨1, 2, 5⟩
  let shape : ContestShape := ⟨.of "council", 3, 1, 3, false, 6⟩
  let mk := fun (slot col i : Nat) (v : UInt8) =>
    WriteInChunks.Chunk.mk h ⟨slot,col,i⟩ ⟨#[v]⟩ ⟨#[v+1]⟩
  let a := mk 0 1 0 0x10
  let b := mk 0 1 1 0x20
  let c := mk 0 1 2 0x30
  let d := mk 1 2 0 0x10
  let e := mk 1 2 1 0x40
  let f := mk 1 2 2 0x50
  let chunks := [a,b,c,d,e,f]
  let .ok bound := WriteInChunks.bind shape layout h raw | throw (IO.userError "part refused")
  unless bound = chunks do throw (IO.userError "wrong slot, column, offset or ciphertext")
  let missing ← hex (common ++ "85" ++ firstFive)
  let shorter ← pin "df80403ccd952ffce97b9fc56c6ffefe2b9b9b8ebd2322d0c981c7e37636d819"
  let swapped ← hex (common ++ "86" ++ "824120412182411041118241304131824110411182414041418241504151")
  for (l, bytes, digest, want) in [
      (layout, swapped, h, "ballot.part"),
      (layout, missing, shorter, "ballot.shape"), (layout, missing, h, "ballot.part"),
      (⟨1, 2, 4⟩, raw, h, "ballot.shape"), (⟨0, 2, 5⟩, raw, h, "ballot.shape"),
      (⟨3, 0, 5⟩, raw, h, "ballot.shape"), (⟨1, 2, 0⟩, raw, h, "ballot.shape")] do
    unless (match WriteInChunks.bind shape l digest bytes with | .error err => err == want | _ => false) do
      throw (IO.userError "invalid layout, digest or payload accepted")

  let opened := fun (xs : List WriteInChunks.Chunk) (ws : List (Option UInt16)) =>
    WriteInChunks.reconstruct shape layout h raw (xs.zip ws)
  let names : List (Option UInt16) :=
    [some 0x4a6f, some 0x73c3, some 0xa900, some 0x4a6f, some 0, some 0]
  -- The UTF-8 for é crosses a word boundary. Slot 1 must start afresh.
  for (ws, want) in [(names, [some "José",some "Jo"]),
      (names.set 2 (some 0xa941), [none,some "Jo"]), -- nonzero sixth byte
      (names.set 1 none, [none,some "Jo"]),          -- no 16-bit discrete log
      (names.set 1 (some 0x00c3), [none,some "Jo"]), -- nonzero after padding
      (names.set 1 (some 0x73ff), [none,some "Jo"]), -- invalid UTF-8
      (names.set 1 (some 0x00), [none,some "Jo"]),   -- padding crosses words
      (names.set 3 (some 0xc280), [some "José",none]), -- C1 control
      (names.set 3 (some 0), [some "José",some ""])] do
    let .ok got := opened chunks ws | throw (IO.userError "assignments refused")
    unless got == want do throw (IO.userError "wrong slot reconstruction")
  let .ok full := WriteInChunks.reconstruct shape {layout with maxBytes := 6} h raw
      (chunks.zip (names.set 2 (some 0xa921))) | throw (IO.userError "even layout refused")
  unless full == [some "José!", some "Jo"] do throw (IO.userError "even byte bound")
  for wrong in [[a,b,c,d,e], [a,b,c,d,e,f,f], [a,b,b,d,e,f],
      [b,a,c,d,e,f], [d,b,c,a,e,f], [a,b,c,{d with alpha := b.alpha},e,f],
      [a,b,c,{d with owner.column := 1},e,f], [a,b,c,{d with part := shorter},e,f]] do
    let ws := names ++ [some 0]
    unless (opened wrong ws matches .error "tally.opened") do
      throw (IO.userError "incorrect opening assignment accepted")

def main : IO Unit := do
  writeInVectors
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
