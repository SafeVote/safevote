import SafeVote.Cbor.Rows
import SafeVote.Cbor.Codec

/-! Raw bytes chosen independently of the encoder. -/

open SafeVote.Cbor

private def reject (limits : Limits) (bytes : ByteArray) (expected : Refusal) : IO Unit := do
  match decodeRows limits bytes with
  | .ok _ => throw (IO.userError s!"expected {expected.code}, accepted the sequence")
  | .error e => unless e == expected do
    throw (IO.userError s!"expected {expected.code}, got {e.code}")

-- Synthetic alternatives in a flat record. The first field is common.
-- The tag decides which fields follow, including a branch with no payload.
private abbrev Selected := UInt64 × ((Bool × Unit) ⊕ (UInt64 × Unit) ⊕ Unit)

private def selected : Codec Selected :=
  Codec.record (.field .uint64 (.choice
    (.or (.one "a" (.field .bool .nil))
      (.or (.one "b" (.field .uint64 .nil)) (.one "c" .nil)))))

-- A tag can also occupy the first field. The selected fields stay flat.
example : (Codec.record (.choice (.or (.one "a" (.field .bool .nil)) (.one "c" .nil)))).enc
    (.inl (true, ())) = .array [.text "a", .uint 1] := rfl

-- Reusing a tag cannot meet the disjointness condition of Choices.or.
example : ¬ (∀ k ∈ (Choices.one "a" .nil).keys,
    k ∉ (Choices.one "a" (.field .bool .nil)).keys) := by decide

private def checkChoices : IO Unit := do
  let limits : Limits := ⟨2, 8⟩
  let accept := fun (raw : Array UInt8) (value : Selected) => do
    unless selected.encode value == ⟨raw⟩ do throw (IO.userError "choice encoding")
    let .ok found := selected.decode limits ⟨raw⟩
      | throw (IO.userError "choice refused")
    unless found == value do throw (IO.userError "wrong choice")
  let refuse := fun (raw : Array UInt8) (expected : Refusal) => do
    match selected.decode limits ⟨raw⟩ with
    | .ok _ => throw (IO.userError s!"expected {expected.code}, accepted a choice")
    | .error e => unless e == expected do
      throw (IO.userError s!"expected {expected.code}, got {e.code}")
  accept #[0x83, 7, 0x61, 0x61, 1] (7, .inl (true, ()))
  accept #[0x83, 7, 0x61, 0x62, 2] (7, .inr (.inl (2, ())))
  accept #[0x82, 7, 0x61, 0x63] (7, .inr (.inr ()))
  refuse #[0x81, 7] .wrongLength
  refuse #[0x82, 7, 0] .wrongType
  refuse #[0x82, 7, 0x61, 0x20] .token
  refuse #[0x82, 7, 0x61, 0x64] .unknownValue
  refuse #[0x82, 7, 0x61, 0x61] .wrongLength
  refuse #[0x83, 7, 0x61, 0x63, 0] .wrongLength
  -- The payload 2 would be valid for b. A failed a must never fall back to b.
  refuse #[0x83, 7, 0x61, 0x61, 2] .outOfRange
  refuse #[0x83, 7, 0x61, 0x61, 0x81, 1] .wrongType
  refuse #[0x83, 7, 0x61, 0x62, 0x18, 2] .notShortest

def main : IO Unit := do
  checkChoices
  let .ok #[] := decodeRows ⟨0, 0⟩ .empty
    | throw (IO.userError "empty sequence")
  -- Four rows, each at most three bytes. An LF inside a byte string is data.
  let mixed : ByteArray := ⟨#[0x18, 24, 0x42, 10, 0, 0x62, 0xc3, 0xa9, 0x82, 0, 1]⟩
  let .ok #[.uint 24, .bytes payload, .text "é", .array [.uint 0, .uint 1]] :=
      decodeRows ⟨1, 3⟩ mixed | throw (IO.userError "row order or framing")
  unless payload == (⟨#[10, 0]⟩ : ByteArray) do throw (IO.userError "payload changed")
  -- The first fault wins. Neither a valid prefix nor a later fault hides it.
  reject ⟨1, 3⟩ ⟨#[1, 0x18, 0, 0xff]⟩ .notShortest
  reject ⟨1, 3⟩ ⟨#[1, 0x61, 0x80, 2]⟩ .badUtf8
  reject ⟨1, 3⟩ ⟨#[1, 0x81, 0x80]⟩ .depthLimit
  reject ⟨1, 3⟩ ⟨#[1, 0x43, 0, 1, 2]⟩ .sizeLimit
  reject ⟨1, 3⟩ ⟨#[1, 0x42, 0]⟩ .truncated
  reject ⟨1, 3⟩ ⟨#[1, 0x18]⟩ .truncated
  reject ⟨0, 0⟩ ⟨#[0]⟩ .sizeLimit
  let many : ByteArray := ⟨Array.replicate 65536 0⟩
  let .ok rows := decodeRows ⟨0, 1⟩ many | throw (IO.userError "many small rows")
  unless rows.size == many.size do throw (IO.userError "lost rows")
  reject ⟨0, 2⟩ (many.push 0x18) .truncated
  IO.println "Sequential CBOR rows passed"
