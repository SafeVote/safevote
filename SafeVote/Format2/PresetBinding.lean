import SafeVote.Format2.LockedLog

/-! One pinned policy comparison for both §4.11 proposals and signed definitions. -/
namespace SafeVote.Format2.PolicyPreset
open Profile Cbor

/-- The non-reference fields in CDDL wire order. The last policy field, `preset`,
    carries the reference being checked and is always exempt from comparison. -/
def fieldNames : List String :=
  ["replacement", "precedence", "acceptance", "cureDeadline", "castAsIntended", "check",
   "mismatchThreshold", "writeInModes", "credentialTypes", "minimumGroupSize", "retention", "limits"]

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

/-- Decode and authenticate the body once per record. Keep the exact bytes
    for §8.1 fingerprints, even when several definition versions refer to it. -/
structure Template where
  pin : Digest
  raw : Bytes
  name : Token
  jurisdiction : String
  openFields : List Token
  baseline : List Value
  pinned : sha raw = pin.val
  canonical : raw = Cbor.encode (.array [.text name.val, .text jurisdiction,
    .array baseline, .array (openFields.map fun t => .text t.val)])

/-- The binding checks the original fields, including the reference itself.
    No replacement bytes ever enter a signed definition or its digest. -/
def Template.compare (t : Template) (proposed : List Value) :
    Check (Checked t.pin t.raw (Cbor.encode (.array proposed))) := do
  require (proposed.length == 13) "definition.preset"
  match ref : (proposed[12]? : Option Value) with
  | some (.array [.bytes target]) =>
    if same : target = t.pin.val then
      if agreed : fixed t.baseline proposed t.openFields = true then
        return ⟨t.name, t.jurisdiction, t.openFields, t.baseline, proposed, t.pinned,
          t.canonical, rfl, by simpa [same] using ref, agreed⟩
      else throw "definition.preset"
    else throw "definition.preset"
  | _ => throw "definition.preset"

end SafeVote.Format2.PolicyPreset
