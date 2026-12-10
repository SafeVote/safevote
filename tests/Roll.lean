import SafeVote.Format2.Roll

/-! Synthetic roll heads and leaves. The fixed byte layouts are independent
    of the CBOR codecs. Digests below were calculated with Python hashlib. -/

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.Roll SafeVote.Cbor

private def sample (offset : Nat) : Digest :=
  ⟨⟨(Array.range 32).map fun i => (offset + i).toUInt8⟩, by simp [ByteArray.size]⟩

private def pin (raw : Bytes) : Digest := ⟨sha raw, Log.sha_size _⟩
private def a := Token.of "A"
private def b := Token.of "B"
private def c := Token.of "C"
private def units := [a, b, c]

private def head (size : UInt64) (ranges : List Roll.Range) : Bytes :=
  Head.encode ⟨size, sample 0, ranges, sample 32⟩

private def accept (raw : Bytes) : IO Unit := do
  let .ok h := readHead units (pin raw) raw | throw (IO.userError "valid roll head refused")
  unless h.encode == raw do throw (IO.userError "roll head did not round trip")

private def refuse (raw : Bytes) (code : String) (ids := units) (expected := pin raw) :
    IO Unit := do
  match readHead ids expected raw with
  | .ok _ => throw (IO.userError s!"expected head refusal {code}")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def badLeaf (raw : Bytes) (code : String) : IO Unit := do
  match readLeaf raw with
  | .ok _ => throw (IO.userError s!"expected leaf refusal {code}")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def oct32 (offset : Nat) : Bytes := ⟨#[0x58, 32]⟩ ++ (sample offset).val

def main : IO Unit := do
  let leaf := (⟨#[0x86]⟩ : Bytes) ++ oct32 0 ++ oct32 32 ++ ⟨#[0x65]⟩ ++ "style".toUTF8 ++
    ⟨#[0x61, 65, 0x66]⟩ ++ "uocava".toUTF8 ++ oct32 64
  let .ok l := readLeaf leaf | throw (IO.userError "valid leaf refused")
  unless l.handle == sample 0 && l.credentialId == sample 32 && l.styleId.val == "style" &&
      l.unitId == a && l.category.val == "uocava" && l.regCommit == sample 64 &&
      l.encode == leaf && Hash.Sha256.Hex.encode (Log.leafHash leaf) ==
        "0fdc67db36da70be69b0c24fe7d8dc764e41aefbd897fe07474b798af627a023" do
    throw (IO.userError "wrong leaf data or hash")
  badLeaf (leaf.push 0) "encoding.trailing"
  badLeaf (⟨#[0x98, 6]⟩ ++ leaf.extract 1 leaf.size) "encoding.not-shortest"
  badLeaf (leaf.set! 76 32) "encoding.token"
  badLeaf (⟨#[0x86, 0x40]⟩ ++ leaf.extract 35 leaf.size) "encoding.shape"
  badLeaf (zeros (headerLimit + 1)) "row.oversize"
  -- Huge advertised arrays are stopped before expansion, even if truncated.
  let bomb : Bytes := ⟨#[0x9a, 0x00, 0x10, 0x00, 0x00]⟩
  badLeaf bomb "limits.exceeded"
  badLeaf (⟨#[0x87]⟩ ++ zeros 7) "limits.exceeded"

  let raw := (⟨#[0x84, 3]⟩ : Bytes) ++ oct32 0 ++
    ⟨#[0x83, 0x83, 0x61, 65, 0, 1, 0x83, 0x61, 66, 1, 0, 0x83, 0x61, 67, 1, 2]⟩ ++ oct32 32
  unless Hash.Sha256.Hex.encode (sha raw) ==
      "d0786cb7c64b761161951a487405a6d2e1d3552383965dc0b8d9625b99929943" do
    throw (IO.userError "head digest")
  accept raw
  let .ok h := readHead units (pin raw) raw | throw (IO.userError "head refused")
  unless h.size == 3 && h.root == sample 0 && h.keySalt == sample 32 &&
      h.ranges.map (·.unitId) == units && h.ranges.map (·.start) == [0, 1, 1] &&
      h.ranges.map (·.count) == [1, 0, 2] do throw (IO.userError "wrong head fields")
  refuse raw "row.body-digest" units (pin (raw.push 0))
  refuse raw "roll.range" [b, a, c]
  refuse raw "limits.exceeded" [a, b]
  refuse raw "roll.range" [a, b, c, .of "D"]
  refuse (head 3 [⟨a, 0, 1⟩, ⟨a, 1, 0⟩, ⟨c, 1, 2⟩]) "roll.range" [a, a, c]
  refuse (head 3 []) "encoding.shape"
  refuse (head 0 [⟨a, 0, 0⟩, ⟨b, 0, 0⟩, ⟨c, 0, 0⟩]) "roll.order"
  for rs in [[⟨a, 1, 1⟩, ⟨b, 2, 0⟩, ⟨c, 2, 1⟩], [⟨a, 0, 1⟩, ⟨b, 2, 0⟩, ⟨c, 2, 1⟩],
      [⟨a, 0, 2⟩, ⟨b, 1, 0⟩, ⟨c, 1, 2⟩], [⟨a, 0, 1⟩, ⟨c, 1, 2⟩],
      [⟨a, 0, 1⟩, ⟨b, 1, 0⟩, ⟨c, 1, 1⟩]] do
    refuse (head 3 rs) "roll.range"
  let max : UInt64 := 0xffffffffffffffff
  accept (head max [⟨a, 0, 0⟩, ⟨b, 0, max⟩, ⟨c, max, 0⟩])
  refuse (head 1 [⟨a, 0, max⟩, ⟨b, max, 1⟩, ⟨c, 0, 1⟩]) "roll.range"
  refuse (head 1 [⟨a, 0, 0⟩, ⟨b, 0, max⟩, ⟨c, max, 2⟩]) "roll.range"
  refuse (raw.push 0) "encoding.trailing"
  refuse (⟨#[0x84, 0x18, 3]⟩ ++ raw.extract 2 raw.size) "encoding.not-shortest"
  refuse (raw.set! 39 32) "encoding.token"
  refuse (⟨#[0x84, 3, 0x40]⟩ ++ raw.extract 36 raw.size) "encoding.shape"
  refuse bomb "limits.exceeded"
  refuse (zeros (headLimit + 1)) "row.oversize" units (pin .empty)
  IO.println "Draft roll head, range and leaf checks passed"
