import SafeVote.Cbor.Codec
import SafeVote.ElectionGuard.Parameters

/-! # Format 2 suite descriptors (§1.4)

The structural codec follows the two flat alternatives of `group-params`.
The registry check also requires the full suite object named by the definition.
It checks metadata only. It supplies no curve arithmetic, hash-to-group method
or evidence that a particular ciphertext is valid. -/

namespace SafeVote.Format2
open Cbor

inductive GroupParams where
  | int (p q g : ByteArray)
  | curve (name : Token)
  deriving DecidableEq

namespace GroupParams

/-- The schema leaves the byte strings opaque. The outer reader limits the
    bytes and the registry below fixes every byte of the integer parameters. -/
private def bstr : Codec ByteArray where
  enc := .bytes
  dec
    | .bytes bs => .ok bs
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v _ h := by cases v <;> cases h; rfl

def codec : Codec GroupParams :=
  (Codec.record (.choice (.or
    (.one "int" (.field bstr (.field bstr (.field bstr .nil))))
    (.one "curve" (.field .token .nil))))).iso
    (fun | .inl (p, q, g, ()) => .int p q g | .inr (name, ()) => .curve name)
    (fun | .int p q g => .inl (p, q, g, ()) | .curve name => .inr (name, ()))
    (by intro a; cases a <;> rfl)
    (by intro a; cases a <;> rfl)

theorem int_fields (p q g : ByteArray) :
    codec.enc (.int p q g) = .array [.text "int", .bytes p, .bytes q, .bytes g] := rfl

theorem curve_fields (name : Token) :
    codec.enc (.curve name) = .array [.text "curve", .text name.val] := rfl

/-- Switching the group variant cannot preserve the bytes. -/
theorem tags_disjoint (p q g : ByteArray) (name : Token)
    (hsize : (codec.encode (.int p q g)).size < 2 ^ 64) :
    codec.encode (.int p q g) ≠ codec.encode (.curve name) := by
  intro h
  cases codec.encode_injective hsize h

end GroupParams

structure SuiteSpec where
  id : Token
  group : GroupParams
  orderBits : UInt64
  eltBytes : UInt64
  scalarBytes : UInt64
  hash : Token
  h2s : Token
  h2g : Token
  deriving DecidableEq

namespace SuiteSpec

def codec : Codec SuiteSpec :=
  (Codec.record (.field .token (.field GroupParams.codec (.field .uint64
    (.field .uint64 (.field .uint64 (.field .token (.field .token (.field .token .nil))))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1,
      t.2.2.2.2.2.2.1, t.2.2.2.2.2.2.2.1⟩)
    (fun s => (s.id, s.group, s.orderBits, s.eltBytes, s.scalarBytes, s.hash, s.h2s, s.h2g, ()))

/-- The eight fields of the suite object in the order used by §3.2. -/
theorem fields (s : SuiteSpec) :
    codec.enc s = .array [.text s.id.val, GroupParams.codec.enc s.group, .uint s.orderBits,
      .uint s.eltBytes, .uint s.scalarBytes, .text s.hash.val, .text s.h2s.val, .text s.h2g.val] := rfl

theorem depth (s : SuiteSpec) : (codec.enc s).depth = 2 := by
  cases s with
  | mk _ group _ _ _ _ _ _ => cases group <;> rfl

/-- Reuse the published big-endian p, q and g directly. -/
def int4096 : SuiteSpec :=
  let group := ElectionGuard.standardGroup
  ⟨.of "sv2-int4096-sha256", .int group.p group.q group.g, 256, 512, 32,
   .of "sha256", .of "reduce", .of "int-cofactor"⟩

def p384 : SuiteSpec :=
  ⟨.of "sv2-p384-sha512", .curve (.of "P-384"), 384, 49, 48,
   .of "sha512", .of "reduce", .of "p384-sswu"⟩

/-- Only the two named descriptors. The reserved P-521 id has no entry. -/
def registered (id : Token) : Option SuiteSpec :=
  if id = int4096.id then some int4096
  else if id = p384.id then some p384
  else none

/-- A successful lookup binds the external id to the embedded field. -/
theorem registered_id {id : Token} {s : SuiteSpec} (h : registered id = some s) : s.id = id := by
  unfold registered at h
  split at h
  · rename_i eq
    cases h
    exact eq.symm
  · split at h
    · rename_i eq
      cases h
      exact eq.symm
    · cases h

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .unknownValue | .outOfRange => "encoding.shape"
  | e => e.code

/-- The definition selects the suite independently of the encoded object. -/
def read (id : Token) (limits : Limits) (raw : ByteArray) : Except String SuiteSpec :=
  match codec.decode limits raw with
  | .error e => .error (refusal e)
  | .ok s =>
    match registered id with
    | none => .error "suite.unknown"
    | some expected => if s = expected then .ok s else .error "suite.params"

/-- Acceptance characterizes the exact registered bytes under the supplied
    reader limits. Both the group tag and every parameter are committed. -/
theorem read_iff {id : Token} {limits : Limits} (hl : limits.size < 2 ^ 64)
    {raw : ByteArray} {s : SuiteSpec} :
    read id limits raw = .ok s ↔
      registered id = some s ∧ raw = codec.encode s ∧ 2 ≤ limits.depth ∧ raw.size ≤ limits.size := by
  constructor
  · intro h
    unfold read at h
    split at h
    · cases h
    · rename_i a ha
      split at h
      · cases h
      · rename_i expected he
        split at h
        · rename_i same
          cases h
          subst expected
          refine ⟨he, codec.encode_of_decode ha, ?_⟩
          unfold Codec.decode at ha
          split at ha
          · cases ha
          · rename_i v hv
            rw [← codec.enc_dec v s ha] at hv
            simpa only [depth] using (Cbor.decode_ok hv).2
        · cases h
  · rintro ⟨found, rfl, hd, hs⟩
    unfold read
    rw [codec.decode_encode hl s (by rw [depth]; exact hd) hs, found]
    simp

end SuiteSpec
end SafeVote.Format2
