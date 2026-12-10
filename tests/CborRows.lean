import SafeVote.Cbor.Rows

/-! Raw bytes chosen independently of the encoder. -/

open SafeVote.Cbor

private def reject (limits : Limits) (bytes : ByteArray) (expected : Refusal) : IO Unit := do
  match decodeRows limits bytes with
  | .ok _ => throw (IO.userError s!"expected {expected.code}, accepted the sequence")
  | .error e => unless e == expected do
    throw (IO.userError s!"expected {expected.code}, got {e.code}")

def main : IO Unit := do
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
