import SafeVote.Format2.Definition

/-! Compare a proposed policy with an independently pinned §4.11 preset.
    An election using this comparison supplies its own closing time. -/
namespace SafeVote.Format2.PolicyPreset
open Profile Cbor

abbrev maxBytes := Authorities.maxBytes

private def decode (raw : Bytes) : Check {v : Value // raw = Cbor.encode v} := do
  require (withinNodes raw 262144 1 0) "limits.exceeded"
  match decoded : Cbor.decode ⟨16, maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok v => return ⟨v, Cbor.encode_of_decode decoded⟩

private def openTokens (names : List Value) :
    Check {ts : List Token // ts.map (fun t => Value.text t.val) = names} := do
  let codec := Codec.list Codec.token 0 names.length
  match h : codec.dec (.array names) with
  | .error _ => throw "definition.preset"
  | .ok xs =>
    require (xs.val.all fun t => t.val == "preset" || fieldNames.contains t.val) "definition.preset"
    have eq : Value.array (xs.val.map (fun t => Value.text t.val)) = .array names :=
      codec.enc_dec _ xs h
    return ⟨xs.val, Value.array.inj eq⟩

/-- Only the adopted retention must reach the election close. Both the
    template and the election check the ordering of publication and archive. -/
def prepare (caps : Definition.Caps) (pin : Digest) (raw : Bytes) :
    Check {t : Template // t.pin = pin ∧ t.raw = raw} := do
  require (raw.size ≤ maxBytes) "row.oversize"
  if pinned : sha raw = pin.val then
    let ⟨preset, presetBytes⟩ ← decode raw
    match hp : preset with
    | .array [nameVal, .text jurisdiction, .array baseline, .array names] =>
      match readName : Definition.token nameVal with
      | .error _ => throw "definition.preset"
      | .ok name =>
        require (isPlain jurisdiction) "encoding.control-char"
        let ⟨allowed, wires⟩ ← openTokens names
        require (baseline.length == 13) "definition.preset"
        let some (Value.array []) := (baseline[12]? : Option Value) | throw "definition.preset"
        let _ ← Definition.policy caps 0 (.array baseline)
        have n := Definition.token_value readName
        return ⟨⟨pin, raw, name, jurisdiction, allowed, baseline, pinned,
          by simpa [hp, n, wires] using presetBytes⟩, rfl, rfl⟩
    | _ => throw "definition.preset"
  else throw "row.body-digest"

/-- Compare a proposed policy offline, with the same binding used when
    verifying the signed record. -/
def verify (caps : Definition.Caps) (closes : UInt64) (pin : Digest)
    (presetRaw policyRaw : Bytes) : Check (Checked pin presetRaw policyRaw) := do
  require (policyRaw.size ≤ maxBytes) "row.oversize"
  let ⟨t, pinEq, rawEq⟩ ← prepare caps pin presetRaw
  let ⟨proposal, proposedBytes⟩ ← decode policyRaw
  match hq : proposal with
  | .array proposed =>
    let checked ← t.compare proposed
    let _ ← Definition.policy caps closes (.array (proposed.set 12 (.array [])))
    return ⟨checked.name, checked.jurisdiction, checked.openFields, checked.baseline,
      checked.proposed, by rw [← rawEq, ← pinEq]; exact checked.pinned,
      by rw [← rawEq]; exact checked.presetBytes,
      by rw [proposedBytes, hq]; exact checked.proposedBytes,
      by rw [← pinEq]; exact checked.reference, checked.agreed⟩
  | _ => throw "definition.preset"

end SafeVote.Format2.PolicyPreset
