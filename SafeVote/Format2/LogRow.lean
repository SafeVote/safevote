import SafeVote.Format2.LogEntry

/-! # Names that cannot denote log entries (§2.5)

Keep the structural codec usable for inspection. Record readers must reject
registered bodies without a log entry, even when marked skippable. They
separately enforce supported versions and criticality for other names. -/

namespace SafeVote.Format2.LogEntry

def bodyOnly (name : String) : Bool :=
  ["definition", "policy-preset", "roll-head", "roll-leaf", "credential",
   "ballot-part", "mix-chunk", "open-chunk", "received", "refusal"].contains name

def decodeRow (limits : Cbor.Limits) (raw : ByteArray) : Except String LogEntry :=
  match decode limits raw with
  | .error reason => .error reason
  | .ok e => if bodyOnly e.rowType.val then .error "encoding.shape" else .ok e

theorem decodeRow_ok {limits : Cbor.Limits} {raw : ByteArray} {entry : LogEntry}
    (ok : decodeRow limits raw = .ok entry) :
    decode limits raw = .ok entry ∧ bodyOnly entry.rowType.val = false := by
  unfold decodeRow at ok
  cases h : decode limits raw with
  | error => simp [h] at ok
  | ok e =>
    cases valid : bodyOnly e.rowType.val <;> simp [h, valid] at ok
    cases ok
    exact ⟨rfl, valid⟩

end SafeVote.Format2.LogEntry
