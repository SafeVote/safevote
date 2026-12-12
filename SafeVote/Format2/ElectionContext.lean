import SafeVote.Profile.PublicProof
import SafeVote.Format2.BallotHeader
import SafeVote.Format2.Suite

/-! # Draft integer election context (§3.2)

The caller authenticates the definition, roll head, ceremony and amendment
rows and supplies the share keys in guardian index order. This module checks
the group encodings and count. It does not replay the ceremony, establish
that the keys came from its commitments or authorize an amendment. -/

namespace SafeVote.Format2.ElectionContext
open Profile Cbor

/-- The integer suite uses the exact 512-byte big-endian representation.
    §9.2 excludes the identity for the joint key only. -/
structure Keys where
  jointBytes : Bytes
  shareBytes : List Bytes
  count : UInt64
  width : jointBytes.size = 512
  member : Profile.member (num jointBytes) = true
  nontrivial : num jointBytes ≠ 1
  length : shareBytes.length = count.toNat
  enough : 2 ≤ count.toNat
  valid : ∀ b ∈ shareBytes, b.size = 512 ∧ Profile.member (num b) = true

def Keys.joint (k : Keys) : Nat := num k.jointBytes

def Keys.shares (k : Keys) : List Nat := k.shareBytes.map num

theorem Keys.shares_length (k : Keys) : k.shares.length = k.count.toNat := by
  rw [shares, List.length_map, k.length]

theorem Keys.shares_member (k : Keys) {y : Nat} (h : y ∈ k.shares) :
    Profile.member y = true := by
  obtain ⟨b, hb, rfl⟩ := List.mem_map.mp h
  exact (k.valid b hb).2

/-- The count comes from the authenticated definition, independently of
    the list of ceremony results. The caller enforces its resource budget. -/
def Keys.read (expected : UInt64) (joint : Bytes) (shares : List Bytes) : Check Keys :=
  if enough : 2 ≤ expected.toNat then
    if length : shares.length = expected.toNat then
      if width : joint.size = 512 then
        if member : Profile.PublicProof.publicMember (num joint) = true then
          if trivial : num joint = 1 then .error "ceremony.incomplete"
          else if ok : shares.all (fun b => b.size == 512 && Profile.PublicProof.publicMember (num b)) = true then
            .ok ⟨joint, shares, expected, width, member, trivial, length, enough, by
              simpa only [Profile.PublicProof.publicMember, List.all_eq_true, Bool.and_eq_true, beq_iff_eq] using ok⟩
          else .error "suite.element"
        else .error "suite.element"
      else .error "suite.element"
    else .error "ceremony.incomplete"
  else .error "definition.invalid"

private def hash (preimage : Bytes) : Digest := ⟨sha preimage, Log.sha_size _⟩

private theorem hash_collision {a b : Bytes} (h : hash a = hash b) (ne : a ≠ b) :
    Log.Collide a b := ⟨ne, Subtype.mk.inj h⟩

attribute [local irreducible] hash

private def input (label : String) (fields : List Value) : Bytes :=
  ("sv2/" ++ label).toUTF8.push 0 ++ Cbor.encode (.array fields)

/-- H_S and H_D precede group operations. The caller selects the registered descriptor. -/
def suiteFor (s : SuiteSpec) : Digest := hash (input "suite" [SuiteSpec.codec.enc s])

def suite : Digest := suiteFor SuiteSpec.int4096

def definitionFor (s : SuiteSpec) (definitionDigest : Digest) : Digest :=
  hash (input "definition" [.bytes (suiteFor s).val, .bytes definitionDigest.val])

def definition (definitionDigest : Digest) : Digest :=
  definitionFor SuiteSpec.int4096 definitionDigest

def roll (hd rollHeadDigest : Digest) : Digest :=
  hash (input "roll" [.bytes hd.val, .bytes rollHeadDigest.val])

def keysInput (hr ceremonyHash : Digest) (keys : Keys) : Bytes :=
  input "keys" [.bytes hr.val, .bytes ceremonyHash.val, .bytes keys.jointBytes,
    .array (keys.shareBytes.map Value.bytes)]

/-- The election code, fixed before the first amendment. -/
def election (definitionDigest rollHeadDigest ceremonyHash : Digest) (keys : Keys) : Digest :=
  hash (keysInput (roll (definition definitionDigest) rollHeadDigest) ceremonyHash keys)

def stateInput (previous amendment : Digest) : Bytes :=
  input "state" [.bytes previous.val, .bytes amendment.val]

/-- Apply exactly the prefix of amendment row ids named by the ballot. -/
def state (initial : Digest) (amendments : List Digest) : Digest :=
  amendments.foldl (fun prev id => hash (stateInput prev id)) initial

/-- The actual hash inputs, in amendment order. Used to name a collision. -/
def stateInputs (initial : Digest) : List Digest → List Bytes
  | [] => []
  | id :: rest => stateInput initial id :: stateInputs (hash (stateInput initial id)) rest

private theorem cut {x y u v : Bytes} (width : x.size = y.size)
    (eq : Cbor.encode (.bytes x) ++ u = Cbor.encode (.bytes y) ++ v) : x = y ∧ u = v := by
  rw [encode_bytes, encode_bytes, width, ByteArray.append_assoc, ByteArray.append_assoc,
    ByteArray.append_right_inj] at eq
  exact (ByteArray.append_eq_append_iff_of_size_eq_left width).mp eq

/-- The fixed-width prefix alone determines both input digests and the
    joint key, independently of the size of the guardian array. -/
theorem keysInput_fixes {r r' c c' : Digest} {k k' : Keys}
    (eq : keysInput r c k = keysInput r' c' k') :
    r = r' ∧ c = c' ∧ k.jointBytes = k'.jointBytes ∧ k.joint = k'.joint := by
  simp only [keysInput, input, ByteArray.append_right_inj, encode_array, List.length_cons,
    List.length_nil, encodeAll_cons] at eq
  obtain ⟨hr, rest⟩ := cut (r.property.trans r'.property.symm) eq
  obtain ⟨hc, rest⟩ := cut (c.property.trans c'.property.symm) rest
  have joint := (cut (k.width.trans k'.width.symm) rest).1
  exact ⟨Subtype.ext hr, Subtype.ext hc, joint, congrArg num joint⟩

private theorem stateInput_fixes {x y a b : Digest}
    (eq : stateInput x a = stateInput y b) : x = y ∧ a = b := by
  simp only [stateInput, input, ByteArray.append_right_inj, encode_array, List.length_cons,
    List.length_nil, encodeAll_cons] at eq
  obtain ⟨hx, rest⟩ := cut (x.property.trans y.property.symm) eq
  exact ⟨Subtype.ext hx, Subtype.ext (cut (a.property.trans b.property.symm) rest).1⟩

/-- At the same state number, the digest fixes the original election code
    and every amendment id in order, or two distinct inputs hashed by these
    very chains collide under SHA-256. -/
theorem state_fixes {x y : Digest} {xs ys : List Digest} (length : xs.length = ys.length)
    (same : state x xs = state y ys) :
    (x = y ∧ xs = ys) ∨ Log.CollideIn (stateInputs x xs) (stateInputs y ys) := by
  induction xs generalizing x y ys with
  | nil =>
    cases ys with
    | nil => exact .inl ⟨same, rfl⟩
    | cons => cases length
  | cons a xs ih =>
    cases ys with
    | nil => cases length
    | cons b ys =>
      unfold state at same
      rw [List.foldl_cons, List.foldl_cons] at same
      rw [stateInputs, stateInputs]
      rcases ih (x := hash (stateInput x a)) (y := hash (stateInput y b))
          (Nat.succ.inj length) same with ⟨step, tail⟩ | collision
      · by_cases eq : stateInput x a = stateInput y b
        · obtain ⟨rfl, rfl⟩ := stateInput_fixes eq
          exact .inl ⟨rfl, congrArg (List.cons _) tail⟩
        · exact .inr ⟨_, List.mem_cons_self, _, List.mem_cons_self,
            hash_collision step eq⟩
      · exact .inr (collision.mono (fun _ h => List.mem_cons_of_mem _ h)
          (fun _ h => List.mem_cons_of_mem _ h))

/-- With equal amendment counts, changing the joint key but preserving the
    final state exhibits a collision on either the election code or one of
    the amendment hashes. The two elections may have unrelated inputs. -/
theorem state_fixes_key {d d' r r' c c' : Digest} {k k' : Keys}
    {xs ys : List Digest} (length : xs.length = ys.length)
    (same : state (election d r c k) xs = state (election d' r' c' k') ys) :
    k.joint = k'.joint ∨
      Log.Collide (keysInput (roll (definition d) r) c k)
        (keysInput (roll (definition d') r') c' k') ∨
      Log.CollideIn (stateInputs (election d r c k) xs)
        (stateInputs (election d' r' c' k') ys) := by
  rcases state_fixes length same with ⟨code, _⟩ | collision
  · by_cases eq : k.joint = k'.joint
    · exact .inl eq
    · unfold election at code
      exact .inr (.inl (hash_collision code (fun h => eq (keysInput_fixes h).2.2.2)))
  · exact .inr (.inr collision)

end SafeVote.Format2.ElectionContext
