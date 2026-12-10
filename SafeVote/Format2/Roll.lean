import SafeVote.Cbor.Nodes
import SafeVote.Format2.BallotHeader

/-! # Draft roll bodies and reporting-unit ranges (§5.1)

The caller obtains the ordered unit ids from the authenticated definition
and pins the head's digest independently. These readers do not authenticate
a leaf, check handle order or reconstruct the Merkle root. -/

namespace SafeVote.Format2.Roll
open Cbor Profile

structure Leaf where
  handle : Digest
  credentialId : Digest
  styleId : Token
  unitId : Token
  category : Token
  regCommit : Digest

structure Range where
  unitId : Token
  start : UInt64
  count : UInt64

structure Head where
  size : UInt64
  root : Digest
  ranges : List Range
  keySalt : Digest

def Leaf.codec : Codec Leaf :=
  (Codec.record (.field (.bytes 32) (.field (.bytes 32) (.field .token (.field .token
    (.field .token (.field (.bytes 32) .nil))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1⟩)
    (fun l => (l.handle, l.credentialId, l.styleId, l.unitId, l.category, l.regCommit, ()))

def Range.codec : Codec Range :=
  (Codec.record (.field .token (.field .uint64 (.field .uint64 .nil)))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1⟩)
    (fun r => (r.unitId, r.start, r.count, ()))

/-- The outer byte cap bounds the array. The reader separately requires a
    nonempty list and one range per unit of the definition. -/
private def rangesCodec : Codec (List Range) where
  enc rs := .array (rs.map Range.codec.enc)
  dec
    | .array vs =>
      match Codec.readAll Range.codec.dec vs #[] with
      | .error e => .error e
      | .ok rs => .ok rs.toList
    | _ => .error .wrongType
  dec_enc rs := by simp [Codec.readAll_enc]
  enc_dec v rs ok := by
    cases v with
    | array vs =>
      simp only at ok
      split at ok
      · cases ok
      · rename_i found h
        cases ok
        obtain ⟨xs, hf, hm⟩ := Codec.enc_readAll Range.codec h
        simp only [hf, List.nil_append, hm]
    | _ => cases ok

def Head.codec : Codec Head :=
  (Codec.record (.field .uint64 (.field (.bytes 32) (.field rangesCodec
    (.field (.bytes 32) .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1⟩)
    (fun h => (h.size, h.root, h.ranges, h.keySalt, ()))

def Leaf.encode (l : Leaf) : Bytes := Leaf.codec.encode l

def Head.encode (h : Head) : Bytes := Head.codec.encode h

/-- Every range starts at the current cursor, names the next unique unit
    and advances by exactly its count. The final cursor is the roll size.
    Natural-number arithmetic prevents wraparound at the uint64 boundary. -/
inductive Layout : List Token → List Range → Nat → Nat → Prop where
  | nil (n : Nat) : Layout [] [] n n
  | cons {us : List Token} {rs : List Range} {r : Range} {size : Nat}
      (fresh : r.unitId ∉ us)
      (tail : Layout us rs (r.start.toNat + r.count.toNat) size) :
      Layout (r.unitId :: us) (r :: rs) r.start.toNat size

theorem Layout.summary {units : List Token} {rs : List Range} {offset size : Nat}
    (layout : Layout units rs offset size) :
    rs.map Range.unitId = units ∧ units.Nodup ∧
      offset + (rs.map fun r => r.count.toNat).sum = size := by
  induction layout with
  | nil => simp
  | cons fresh _ ih =>
    simp only [List.map_cons, List.nodup_cons, List.sum_cons, ← Nat.add_assoc]
    exact ⟨congrArg (List.cons _) ih.1, ⟨fresh, ih.2.1⟩, ih.2.2⟩

private def matchesLayout (offset size : Nat) (seen : Std.TreeSet String) :
    List Token → List Range → Bool
  | [], [] => offset == size
  | u :: us, r :: rs =>
    if u = r.unitId ∧ offset = r.start.toNat ∧ u.val ∉ seen then
      matchesLayout (offset + r.count.toNat) size (seen.insert u.val) us rs
    else false
  | _, _ => false

private theorem matchesLayout_ok {units : List Token} {rs : List Range} {offset size : Nat}
    {seen : Std.TreeSet String} (ok : matchesLayout offset size seen units rs = true) :
    Layout units rs offset size ∧ ∀ u ∈ units, u.val ∉ seen := by
  induction units generalizing rs offset seen with
  | nil =>
    cases rs with
    | nil =>
      simp only [matchesLayout, beq_iff_eq] at ok
      subst offset
      exact ⟨.nil _, by simp⟩
    | cons => cases ok
  | cons u us ih =>
    cases rs with
    | nil => cases ok
    | cons r rs =>
      rw [matchesLayout] at ok
      split at ok
      · rename_i guard
        obtain ⟨rfl, rfl, fresh⟩ := guard
        obtain ⟨layout, disjoint⟩ := ih ok
        refine ⟨.cons (fun mem => disjoint _ mem Std.TreeSet.mem_insert_self) layout, ?_⟩
        intro t mem
        rcases List.mem_cons.mp mem with rfl | later
        · exact fresh
        · exact fun h => disjoint t later (Std.TreeSet.mem_insert.mpr (.inr h))
      · cases ok

private def refusal : Refusal → String
  | .wrongLength | .wrongType | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

def readLeaf (body : Bytes) : Check Leaf :=
  if body.size > headerLimit then .error "row.oversize"
  else if !Cbor.withinNodes body 7 1 0 then .error "limits.exceeded"
  else (Leaf.codec.decode ⟨16, headerLimit⟩ body).mapError refusal

theorem readLeaf_ok {body : Bytes} {leaf : Leaf} (ok : readLeaf body = .ok leaf) :
    body = leaf.encode := by
  unfold readLeaf at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  · cases h : Leaf.codec.decode ⟨16, headerLimit⟩ body <;> rw [h] at ok <;> cases ok
    exact Leaf.codec.encode_of_decode h

def headLimit : Nat := 16 * 1024 * 1024

def readHead (units : List Token) (pin : Digest) (body : Bytes) : Check Head :=
  if body.size > headLimit then .error "row.oversize"
  else if sha body ≠ pin.val then .error "row.body-digest"
  -- Four fields and their enclosing array, then four nodes per unit.
  else if !Cbor.withinNodes body (5 + 4 * units.length) 1 0 then .error "limits.exceeded"
  else match Head.codec.decode ⟨16, headLimit⟩ body with
    | .error e => .error (refusal e)
    | .ok h =>
      if h.ranges.isEmpty then .error "encoding.shape"
      else if h.size = 0 then .error "roll.order"
      else if matchesLayout 0 h.size.toNat ∅ units h.ranges then .ok h
      else .error "roll.range"

theorem readHead_ok {units : List Token} {pin : Digest} {body : Bytes} {h : Head}
    (ok : readHead units pin body = .ok h) :
    sha body = pin.val ∧ body = h.encode ∧ 0 < h.size.toNat ∧
      Layout units h.ranges 0 h.size.toNat := by
  unfold readHead at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i pinned
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i head decoded
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i nonzero
  split at ok
  · rename_i matched
    cases ok
    exact ⟨Decidable.not_not.mp pinned, Head.codec.encode_of_decode decoded,
      Nat.pos_of_ne_zero (fun zero => nonzero (UInt64.toNat_inj.mp zero)),
      (matchesLayout_ok matched).1⟩
  · cases ok

end SafeVote.Format2.Roll
