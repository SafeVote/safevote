import SafeVote.Cbor.Codec
import SafeVote.Log.Sound
import SafeVote.Log.Text

/-! # Format 2 log entries

The compact entry of §2.4 is the payload of one Merkle leaf. Its length prefix
belongs to the tile bundle, outside the hash. The entry can be read before the
body is fetched. A record verifier still has to recognise the type and version,
enforce criticality, and compare the id, body digest and public fields. -/

namespace SafeVote.Format2

open Cbor

/-- The six fields of `log-entry` in the draft schema. -/
structure LogEntry where
  rowType : Token
  version : UInt64
  critical : Bool
  id : { b : ByteArray // b.size = 32 }
  bodyDigest : { b : ByteArray // b.size = 32 }
  publicFields : List Value

namespace LogEntry

/-- The row type determines the contents of the public array. Keep every
    CBOR value here, including fields of types the reader cannot interpret. -/
private def publicArray : Codec (List Value) where
  enc := .array
  dec
    | .array xs => .ok xs
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v a h := by
    cases v <;> cases h
    rfl

def codec : Codec LogEntry :=
  (Codec.record (.field Codec.token (.field Codec.uint64 (.field Codec.bool
    (.field (Codec.bytes 32) (.field (Codec.bytes 32) (.field publicArray .nil))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1⟩)
    (fun e => (e.rowType, e.version, e.critical, e.id, e.bodyDigest, e.publicFields, ()))

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange => "encoding.shape"
  | e => e.code

/-- Check the wire limit before the reader's own limits and the six fields. -/
def decode (limits : Limits) (bs : ByteArray) : Except String LogEntry :=
  if bs.size > Log.maxEntryBytes then .error "row.oversize"
  else
    match codec.decode limits bs with
    | .error e => .error (refusal e)
    | .ok entry => .ok entry

/-- Every entry within both limits reads back as itself. -/
theorem decode_encode {limits : Limits} (hlimit : limits.size < 2 ^ 64) (entry : LogEntry)
    (hdepth : (codec.enc entry).depth ≤ limits.depth)
    (hsize : (codec.encode entry).size ≤ limits.size)
    (hwire : (codec.encode entry).size ≤ Log.maxEntryBytes) :
    decode limits (codec.encode entry) = .ok entry := by
  simp only [decode, Nat.not_lt.mpr hwire, ↓reduceIte, codec.decode_encode hlimit entry hdepth hsize]

/-- Each accepted entry has exactly the submitted bytes, inside the wire limit. -/
theorem decode_ok {limits : Limits} {bs : ByteArray} {entry : LogEntry}
    (h : decode limits bs = .ok entry) : bs = codec.encode entry ∧ bs.size ≤ Log.maxEntryBytes := by
  unfold decode at h
  split at h
  · cases h
  · rename_i bound
    split at h
    · cases h
    · rename_i e he
      cases h
      exact ⟨codec.encode_of_decode he, Nat.le_of_not_gt bound⟩

/-- Hashing the decoded entry feeds exactly the submitted bytes to the log. -/
theorem leaf_of_decode {limits : Limits} {bs : ByteArray} {entry : LogEntry}
    (h : decode limits bs = .ok entry) :
    Log.leafHash (codec.encode entry) = Log.leafHash bs :=
  congrArg Log.leafHash (decode_ok h).1.symm

/-- Equal leaf hashes commit to the same six fields or exhibit a collision
    between the two actual SHA-256 inputs. The readers may have different limits. -/
theorem leaf_fixes_entry {first second : Limits} {a b : ByteArray} {x y : LogEntry}
    (ha : decode first a = .ok x) (hb : decode second b = .ok y)
    (h : Log.leafHash a = Log.leafHash b) :
    x = y ∨ Log.Collide (Log.leafInput a) (Log.leafInput b) := by
  rcases Log.leafHash_inj h with same | collision
  · obtain ⟨left, bound⟩ := decode_ok ha
    rw [left] at bound
    exact .inl (codec.encode_injective (Nat.lt_of_le_of_lt bound (by decide))
      (left.symm.trans (same.trans (decode_ok hb).1)))
  · exact .inr collision

/-- A verified inclusion fixes the canonical bytes of the decoded entry at
    this index in any log with the claimed size and root, unless two inputs
    used by the tree and proof collide. -/
theorem inclusion {limits : Limits} {bs root : ByteArray} {entry : LogEntry}
    {index size : Nat} {path : List ByteArray}
    (read : decode limits bs = .ok entry)
    (verified : Log.verifyInclusion index size (Log.leafHash bs) path root = true)
    (entries : List ByteArray) (count : entries.length = size) (tree : Log.mth entries = root) :
    entries[index]? = some (codec.encode entry) ∨
      Log.CollideIn (Log.mthInputs entries)
        (Log.leafInput bs :: Log.inclusionInputs index size (Log.leafHash bs) path) := by
  exact (Log.inclusion_entry verified entries count tree).imp_left fun found =>
    found.trans (congrArg some (decode_ok read).1)

end LogEntry
end SafeVote.Format2
