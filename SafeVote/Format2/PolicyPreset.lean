import SafeVote.Format2.Definition

/-! Compare a proposed policy with an independently pinned §4.11 preset.
    An election using this comparison supplies its own closing time. -/
namespace SafeVote.Format2.PolicyPreset
open Profile Cbor

abbrev maxBytes := Authorities.maxBytes

/-- The non-reference fields in CDDL wire order. The last policy field, `preset`,
    carries the reference being checked and is always exempt from comparison. -/
def fieldNames : List String :=
  ["replacement", "precedence", "acceptance", "cureDeadline", "castAsIntended", "check",
   "mismatchThreshold", "writeInModes", "credentialTypes", "minimumGroupSize", "retention", "limits"]

private def decode (raw : Bytes) : Check {v : Value // raw = Cbor.encode v} := do
  require (withinNodes raw 262144 1 0) "limits.exceeded"
  match decoded : Cbor.decode ⟨16, maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok v => return ⟨v, Cbor.encode_of_decode decoded⟩

/-- Comparing each closed field's canonical encoding also preserves array order,
    including the order of credential preferences. -/
def fixed (baseline proposed : List Value) (permitted : List Token) : Bool :=
  fieldNames.zipIdx.all fun (name, i) =>
    permitted.any (fun t => t.val == name) ||
    (baseline[i]?.map Cbor.encode == proposed[i]?.map Cbor.encode)

structure Checked (pin : Digest) (presetRaw policyRaw : Bytes) where
  name : Token
  jurisdiction : String
  openFields : List Token
  baseline : List Value
  proposed : List Value
  pinned : sha presetRaw = pin.val
  presetBytes : presetRaw = Cbor.encode (.array [.text name.val, .text jurisdiction,
    .array baseline, .array (openFields.map fun t => .text t.val)])
  proposedBytes : policyRaw = Cbor.encode (.array proposed)
  reference : proposed[12]? = some (.array [.bytes pin.val])
  agreed : fixed baseline proposed openFields = true

theorem Checked.closed_field {pin presetRaw policyRaw} (r : Checked pin presetRaw policyRaw)
    {name i} (field : (name,i) ∈ fieldNames.zipIdx)
    (closed : r.openFields.any (fun t => t.val == name) = false) :
    r.baseline[i]?.map Cbor.encode = r.proposed[i]?.map Cbor.encode := by
  have m := (List.all_eq_true.mp r.agreed) _ field
  simpa [closed] using m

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

/-- Verify both canonical byte strings without enabling an election class.
    Digest verification uses the caller's independent pin before either policy
    can be applied. The proposed policy must explicitly name that same pin. -/
def verify (caps : Definition.Caps) (closes : UInt64) (pin : Digest)
    (presetRaw policyRaw : Bytes) : Check (Checked pin presetRaw policyRaw) := do
  require (presetRaw.size ≤ maxBytes && policyRaw.size ≤ maxBytes) "row.oversize"
  if pinned : sha presetRaw = pin.val then
    let ⟨preset, presetBytes⟩ ← decode presetRaw
    let ⟨proposal, proposedBytes⟩ ← decode policyRaw
    match hp : preset, hq : proposal with
    | .array [nameVal, .text jurisdiction, .array baseline, .array names], .array proposed =>
      match readName : Definition.token nameVal with
      | .error _ => throw "definition.preset"
      | .ok name =>
        require (isPlain jurisdiction) "encoding.control-char"
        let ⟨allowed, wires⟩ ← openTokens names
        require (baseline.length == 13 && proposed.length == 13) "definition.preset"
        let some (Value.array []) := (baseline[12]? : Option Value) | throw "definition.preset"
        match ref : (proposed[12]? : Option Value) with
        | some (.array [.bytes target]) =>
          if same : target = pin.val then
            -- Retention in a template can be open. Only the adopted values must
            -- reach the actual closing time. Both policies check public ≤ archive.
            let _ ← Definition.policy caps 0 (.array baseline)
            let _ ← Definition.policy caps closes (.array (proposed.set 12 (.array [])))
            if agreed : fixed baseline proposed allowed = true then
              have n := Definition.token_value readName
              return ⟨name, jurisdiction, allowed, baseline, proposed, pinned,
                by simpa [hp, n, wires] using presetBytes, by simpa [hq] using proposedBytes, by simpa [same] using ref, agreed⟩
            else throw "definition.preset"
          else throw "definition.preset"
        | _ => throw "definition.preset"
    | _, _ => throw "definition.preset"
  else throw "row.body-digest"

end SafeVote.Format2.PolicyPreset
