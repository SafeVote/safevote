import SafeVote.Format2.PacketReader
import SafeVote.Format2.Credential
import SafeVote.Sig
import Lean.Data.Json

/-! Local test setup only. The host generates and consumes the fresh challenge.
    Slot order is first, quiet, second, replacement, as in TestSetup.prepare.
    The host supplies an independently expected definition digest, roll-head
    digest and election code. No private key or voter identity enters here. -/
namespace SafeVote.Format2.TestEnrollment
open Profile PacketReader Cbor
open Lean (Json toJson)

inductive Op where
  | prepare | check | part | verify

def context := "sv2/mldsa65-p384/test-enrollment".toUTF8
private def label := "sv2/test-enrollment/v2"
private def messageLimit := 8500

structure Binding where
  definition : Digest
  roll : Digest
  code : Digest

def message (binding : Binding) (challenge : Bytes) (slot : UInt64) (keys : List Bytes) : Bytes :=
  Cbor.encode (.array [.text label, .bytes binding.definition.val, .bytes binding.roll.val,
    .bytes binding.code.val, .bytes challenge, .uint slot, .array (keys.map Value.bytes)])

/-- The bytes determine all three public pins, the challenge, the role and
    the entire ordered key list. This does not assume collision resistance
    or imply that a digest uniquely determines its underlying document. -/
theorem message_injective {x y : Binding} {a b : Bytes} {i j : UInt64} {ks ls : List Bytes}
    (small : (message x a i ks).size ≤ messageLimit)
    (same : message x a i ks = message y b j ls) :
    x = y ∧ a = b ∧ i = j ∧ ks = ls := by
  unfold message at same small
  have eq := Cbor.encode_injective (Nat.lt_of_le_of_lt small (by decide)) same
  simp only [Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.uint.injEq,
    List.map_inj_right (fun _ _ h => Value.bytes.inj h), true_and, and_true] at eq
  obtain ⟨hd,hr,hc,rest⟩ := eq
  refine ⟨?_,rest⟩
  cases x; cases y
  exact (Binding.mk.injEq ..).mpr ⟨Subtype.ext hd,Subtype.ext hr,Subtype.ext hc⟩

private def valid (challenge : Bytes) (keys : List Bytes) : Bool :=
  challenge.size == 32 && keys.length == 4 && keys.zipIdx.all fun (key,i) =>
    key.size == 2049 && Credential.validPoint key &&
    (keys.take i).all (Credential.separate key)

/-- A device signs only a canonical test enrollment message naming its own
    public key in the selected position. The host supplies that key locally. -/
def matching (binding : Binding) (key raw : Bytes) : Check Unit := do
  require (raw.size ≤ messageLimit) "limits.exceeded"
  let .ok (.array [.text tag, .bytes definition, .bytes roll, .bytes code, .bytes challenge, .uint slot,
      .array [.bytes a, .bytes b, .bytes c, .bytes d]]) := Cbor.decode ⟨4, messageLimit⟩ raw
    | throw "invalid-wire"
  let keys := [a,b,c,d]
  require (definition == binding.definition.val && roll == binding.roll.val &&
    code == binding.code.val) "enrollment.pins"
  require (tag == label && raw == message binding challenge slot keys) "invalid-wire"
  require (valid challenge keys) "credential.type"
  require (keys[slot.toNat]? == some key) "enrollment.key"

private def signature (key raw sig : Bytes) : Bool :=
  Sig.verify (.composite Sig.Composite.MLDSA65_ECDSA_P384_SHA512) key raw sig context

private def agrees (binding : Binding) (challenge : Bytes) (keys signatures : List Bytes) (i : Nat) : Bool :=
  match keys[i]?, signatures[i]? with
  | some key, some sig =>
    signature key (message binding challenge i.toUInt64 keys) sig
  | _, _ => false

structure Verified (binding : Binding) (challenge : Bytes) (keys signatures : List Bytes) : Prop where
  roster : valid challenge keys = true
  length : signatures.length = 4
  checked : ∀ i : Nat, i < 4 → ∃ key sig, keys[i]? = some key ∧ signatures[i]? = some sig ∧
    Sig.verify (.composite Sig.Composite.MLDSA65_ECDSA_P384_SHA512) key
      (message binding challenge i.toUInt64 keys) sig context = true

def verify (binding : Binding) (challenge : Bytes) (keys signatures : List Bytes) :
    Check { _u : Unit // Verified binding challenge keys signatures } := do
  if good : valid challenge keys = true then
    if len : signatures.length = 4 then
      if yes : (List.range 4).all (agrees binding challenge keys signatures) = true then
        return ⟨(),good,len,by
          intro i hi
          have h := List.all_eq_true.mp yes i (List.mem_range.mpr hi)
          unfold agrees at h
          split at h
          · rename_i key sig hk hs
            exact ⟨key,sig,hk,hs,h⟩
          · contradiction⟩
      else throw "enrollment.signature"
    else throw "invalid-wire"
  else throw "credential.type"

private def exactField (n : Nat) : Reader Bytes := do
  let raw ← frame n
  unless raw.size == n do throw "invalid-wire"
  return raw

private def digestField : Reader Digest := do
  let raw ← frame 32
  if h : raw.size = 32 then return ⟨raw,h⟩
  else throw "invalid-wire"

private def pins : Reader Binding := do
  return ⟨← digestField, ← digestField, ← digestField⟩

def limit (op : Op) : Nat :=
  3 * (4 + 32) + match op with
    | .prepare => 4 + 32 + 4 * (4 + 2049)
    | .verify => 4 + 32 + 4 * (4 + 2049) + 4 * (4 + 3405)
    | .check => 4 + 2049 + 4 + messageLimit
    | .part => 4 + 2049 + 4 + messageLimit + 4 + 3405

private def parse (op : Op) : Reader (Bytes × List Bytes × List Bytes) := do
  let challenge ← exactField 32
  let keys ← many 4 (exactField 2049)
  let signatures ← match op with
    | .verify => many 4 (exactField 3405)
    | _ => pure []
  return (challenge, keys, signatures)

private def parseDevice : Reader (Bytes × Bytes) := do
  return (← exactField 2049, ← frame messageLimit)

private def encoded (binding : Binding) (challenge : Bytes) (keys : List Bytes) (i : Nat) : Check Json := do
  let raw := message binding challenge i.toUInt64 keys
  require (raw.size ≤ messageLimit) "limits.exceeded"
  let some s := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return toJson s

def check (op : Op) (input : Bytes) : Check String := do
  require (input.size ≤ limit op) "limits.exceeded"
  let (binding,cursor) ← pins.run {input}
  if let .part := op then
    let ((key,raw),s) ← parseDevice.run cursor
    let (sig,stop) ← (exactField 3405).run s
    require (stop.pos == input.size) "invalid-wire"
    matching binding key raw
    require (signature key raw sig) "enrollment.signature"
    return (Json.mkObj [("check",toJson "verified")]).compress
  if let .check := op then
    let ((key,raw),s) ← parseDevice.run cursor
    require (s.pos == input.size) "invalid-wire"
    matching binding key raw
    return (Json.mkObj [("check",toJson "matched")]).compress
  let ((challenge,keys,signatures),s) ← (parse op).run cursor
  require (s.pos == input.size) "invalid-wire"
  if let .prepare := op then
    require (valid challenge keys) "credential.type"
    let messages ← (List.range 4).mapM (encoded binding challenge keys)
    return (Json.mkObj [("messages",toJson messages)]).compress
  let _ ← verify binding challenge keys signatures
  return (Json.mkObj [("check",toJson "enrolled")]).compress

end SafeVote.Format2.TestEnrollment
