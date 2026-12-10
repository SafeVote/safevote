import SafeVote.Format2.SigningRow
import SafeVote.Format2.SigningCheckpoint
import SafeVote.Format2.SigningEnrollment

/-! Prepare public component inputs for the synthetic key holders. A request
    carries a role and a trusted pin, never an arbitrary signature context.
    The device checks enrollment pins and key ownership separately. -/
namespace SafeVote.Format2.SigningInput

structure Request where
  limit : Nat
  context : ByteArray
  third : Bool
  valid : ByteArray → Bool

private def expected (role hex : String) : Option ByteArray := do
  guard (hex.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? hex
  guard (Hash.Sha256.Hex.encode bytes == hex)
  if h : bytes.size = 32 then
    match role with
    | "ceremony-commit" | "ceremony-share" | "ceremony-final" | "lock" =>
      return (ElectionContext.definition ⟨bytes,h⟩).val
    | _ => return bytes
  else none

def request (kind role pin : String) : Except String Request := do
  match kind, role with
  | "checkpoint", "checkpoint" =>
    unless pin == "-" do throw "signing.input"
    return ⟨600, SigningCheckpoint.context, false, SigningCheckpoint.valid⟩
  | "row", "enrollment" =>
    unless pin == "-" do throw "signing.input"
    return ⟨8500, SigningEnrollment.context, false, SigningEnrollment.valid⟩
  | _, _ =>
    let some context := SigningRow.context kind role | throw "signing.role"
    let some scope := expected role pin | throw "signing.input"
    return ⟨DefinitionWire.maxBytes, context, kind == "record", SigningRow.valid role scope⟩

def check (r : Request) (input : ByteArray) : Except String String :=
  if input.size ≤ r.limit && r.valid input then
    let hex := Hash.Sha256.Hex.encode
    let value := Sig.Composite.representative ElectionLock.algorithm input r.context
    let third := if r.third then hex ElectionLock.slhContext else "-"
    .ok s!"ok {hex value} {hex ElectionLock.algorithm.Label.toUTF8} {third}"
  else .error "signing.input"

/-- No component input is returned unless the selected check accepted
    the same bounded bytes that enter the composite representative. -/
theorem checked {r : Request} {input : ByteArray} {reply : String}
    (ok : check r input = .ok reply) :
    input.size ≤ r.limit ∧ r.valid input = true := by
  unfold check at ok
  split at ok
  · rename_i h
    simpa using h
  · cases ok

private theorem expected_pin {role pin : String} {scope : ByteArray}
    (ok : expected role pin = some scope) :
    ∃ d : Digest, pin = Hash.Sha256.Hex.encode d.val ∧
      scope = (match (generalizing := false) role with
        | "ceremony-commit" | "ceremony-share" | "ceremony-final" | "lock" =>
          (ElectionContext.definition d).val
        | _ => d.val) := by
  simp only [expected, Option.bind_eq_bind, Option.bind_eq_some_iff] at ok
  obtain ⟨_, _, bytes, _, _, canonical, rest⟩ := ok
  simp [guard] at canonical
  split at rest
  · rename_i size
    refine ⟨⟨bytes, size⟩, canonical.symm, ?_⟩
    split at rest <;> simp_all only [Option.pure_def, Option.some.injEq]
  · cases rest

/-- A successful log-row command uses the verifier's context and the exact
    pinned version-one envelope. Ceremony and lock rows derive their scope
    from the definition pin. Later rows use the election code directly. -/
theorem row_checked {kind role pin reply : String} {r : Request} {input : ByteArray}
    (key : kind = "row" ∨ kind = "record") (logRow : role ≠ "enrollment")
    (selected : request kind role pin = .ok r) (accepted : check r input = .ok reply) :
    ∃ (d : Digest) (scope context : ByteArray) (fields : List Cbor.Value),
      pin = Hash.Sha256.Hex.encode d.val ∧
      scope = (match (generalizing := false) role with
        | "ceremony-commit" | "ceremony-share" | "ceremony-final" | "lock" =>
          (ElectionContext.definition d).val
        | _ => d.val) ∧
      SigningRow.context kind role = some context ∧
      input.size ≤ DefinitionWire.maxBytes ∧
      input = "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
        [.bytes scope,.text role,.uint 1,.array fields]) ∧
      reply = (let hex := Hash.Sha256.Hex.encode
        let value := Sig.Composite.representative ElectionLock.algorithm input context
        let third := if kind == "record" then hex ElectionLock.slhContext else "-"
        s!"ok {hex value} {hex ElectionLock.algorithm.Label.toUTF8} {third}") := by
  unfold request at selected
  split at selected
  · rcases key with h | h <;> exact absurd h (by decide)
  · contradiction
  · cases allowed : SigningRow.context kind role with
    | none => rw [allowed] at selected; cases selected
    | some context =>
      rw [allowed] at selected
      cases pinned : expected role pin with
      | none => rw [pinned] at selected; cases selected
      | some scope =>
        rw [pinned] at selected
        cases selected
        obtain ⟨bounded, valid⟩ := checked accepted
        obtain ⟨_, fields, encoded⟩ := SigningRow.valid_scoped valid
        obtain ⟨d, canonical, bound⟩ := expected_pin pinned
        refine ⟨d, scope, context, fields, canonical, bound, rfl, bounded, encoded, ?_⟩
        unfold check at accepted
        split at accepted
        · exact (Except.ok.inj accepted).symm
        · cases accepted

end SafeVote.Format2.SigningInput
