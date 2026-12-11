import SafeVote.Format2.LogEntry

/-! # Binding the public ballot header to a log entry

The caller supplies an election code and a supported version. This check covers
the bytes, the tracker and the public fields of §§2.4, 3.4 and 6.1. The signature
is an opaque byte string. Eligibility, signatures, contest order, parts and
ballot proofs belong to later checks. -/

namespace SafeVote.Format2

open Cbor
open Profile (sha)

abbrev Digest := { b : ByteArray // b.size = 32 }

/-- The wire bound on a header (§2.6). It bounds the signature length and the
    number of parts too, since each part takes at least one byte. -/
def headerLimit : Nat := 1024 * 1024

structure BallotHeader where
  handle : Digest
  credentialId : Digest
  state : UInt64
  revision : UInt64
  styleId : Token
  parts : { xs : List (Token × Digest) // 1 ≤ xs.length ∧ xs.length ≤ headerLimit }
  signature : { b : ByteArray // b.size ≤ headerLimit }

namespace BallotHeader

/-- Check the arity before inspecting individual fields. -/
private def fixed {α : Type} (n : Nat) (fields : Fields α)
    (arity : ∀ a, (fields.enc a).length = n := by intro a; rfl) : Codec α where
  enc a := .array (fields.enc a)
  dec
    | .array xs => if xs.length = n then fields.dec xs else .error .wrongLength
    | _ => .error .wrongType
  dec_enc a := by simp only [arity, ↓reduceIte, fields.dec_enc]
  enc_dec v a h := by
    cases v with
    | array xs =>
      simp only at h
      split at h
      · rw [fields.enc_dec xs a h]
      · cases h
    | _ => cases h

private def voterTag : Codec Digest :=
  (fixed 2 (.field (Codec.enumeration [()] (fun _ => "public"))
    (.field (Codec.bytes 32) .nil))).iso (fun t => t.2.1) (fun h => ((), h, ()))

/-- The fields available before a public-tag ballot is sealed. The caller
    obtains H_A at the checked amendment index independently of the header.
    Neither the part digests nor the signature can enter this preimage. -/
structure Binding where
  amendment : Digest
  handle : Digest
  credentialId : Digest
  revision : UInt64
  styleId : Token

def binding (amendment : Digest) (h : BallotHeader) : Binding :=
  ⟨amendment, h.handle, h.credentialId, h.revision, h.styleId⟩

def Binding.fields (b : Binding) : Value :=
  .array [.bytes b.amendment.val, voterTag.enc b.handle, .bytes b.credentialId.val,
    .uint b.revision, .text b.styleId.val]

def Binding.input (b : Binding) : ByteArray :=
  "sv2/ballot".toUTF8.push 0 ++ Cbor.encode b.fields

/-- H_B from §3.2. The caller checks the amendment index and eligibility. -/
def Binding.digest (b : Binding) : Digest :=
  ⟨Profile.sha b.input, Log.sha_size _⟩

theorem Binding.input_injective {x y : Binding} (bound : (Cbor.encode x.fields).size < 2^64)
    (same : x.input = y.input) : x = y := by
  unfold input at same
  have eq := Cbor.encode_injective bound ((ByteArray.append_right_inj _).mp same)
  change Value.array [.bytes x.amendment.val, .array [.text "public", .bytes x.handle.val],
    .bytes x.credentialId.val, .uint x.revision, .text x.styleId.val] =
    .array [.bytes y.amendment.val, .array [.text "public", .bytes y.handle.val],
    .bytes y.credentialId.val, .uint y.revision, .text y.styleId.val] at eq
  cases x
  cases y
  simp only [Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.uint.injEq,
    Value.text.injEq, and_true, true_and, Binding.mk.injEq, Subtype.ext_iff] at eq ⊢
  exact eq

private def part : Codec (Token × Digest) :=
  (fixed 2 (.field Codec.token (.field (Codec.bytes 32) .nil))).iso
    (fun t => (t.1, t.2.1)) (fun p => (p.1, p.2, ()))

def codec : Codec BallotHeader :=
  (fixed 7 (.field voterTag (.field (Codec.bytes 32) (.field Codec.uint64 (.field Codec.uint64
    (.field Codec.token (.field (Codec.list part 1 headerLimit)
      (.field (Codec.bytesUpTo headerLimit) .nil)))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1, t.2.2.2.2.2.1, t.2.2.2.2.2.2.1⟩)
    (fun h => (h.handle, h.credentialId, h.state, h.revision, h.styleId, h.parts, h.signature, ()))

/-- The six signed fields in their original order. -/
def statement (h : BallotHeader) : List Value :=
  [voterTag.enc h.handle, .bytes h.credentialId.val, .uint h.state, .uint h.revision,
   .text h.styleId.val, .array (h.parts.val.map part.enc)]

theorem body_is_statement_and_signature (h : BallotHeader) :
    codec.enc h = .array (h.statement ++ [.bytes h.signature.val]) := rfl

/-- §3.4 uses the election code and a nested statement, excluding the signature. -/
def signingInput (version : UInt64) (election : Digest) (h : BallotHeader) : ByteArray :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes election.val, .text "ballot-header", .uint version, .array h.statement])

def publicFields (h : BallotHeader) : List Value :=
  [.bytes h.handle.val, .bytes h.credentialId.val, .uint h.state, .uint h.revision]

private def matchesPublic (h : BallotHeader) : List Value → Bool
  | [.bytes handle, .bytes credential, .uint state, .uint revision] =>
    handle == h.handle.val && credential == h.credentialId.val &&
      state == h.state && revision == h.revision
  | _ => false

private theorem matchesPublic_ok {h : BallotHeader} {xs : List Value}
    (ok : matchesPublic h xs = true) : xs = h.publicFields := by
  unfold matchesPublic at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1.1.1, ok.1.1.2, ok.1.2, ok.2]
    rfl
  · cases ok

private def refusal : Refusal → String
  | .wrongLength | .wrongType | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Compare a header body with its previously decoded log entry. -/
def bind (version : UInt64) (election : Digest) (entry : LogEntry) (body : ByteArray) :
    Except String BallotHeader :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "ballot-header" ∨ entry.version ≠ version then
    .error "row.unknown-critical"
  else if body.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha body then .error "row.body-digest"
  else
    match codec.decode ⟨16, headerLimit⟩ body with
    | .error e => .error (refusal e)
    | .ok h =>
      if entry.id.val ≠ sha (signingInput version election h) then .error "row.id"
      else if matchesPublic h entry.publicFields then .ok h
      else .error "row.public"

/-- A successful binding fixes the exact body bytes, their digest, the tracker
    and the projection carried in the log. -/
theorem bind_ok {version : UInt64} {election : Digest} {entry : LogEntry}
    {body : ByteArray} {h : BallotHeader} (ok : bind version election entry body = .ok h) :
    entry.critical = true ∧ entry.rowType.val = "ballot-header" ∧ entry.version = version ∧
    body.size ≤ headerLimit ∧ body = codec.encode h ∧ entry.bodyDigest.val = sha body ∧
    entry.id.val = sha (signingInput version election h) ∧ entry.publicFields = h.publicFields := by
  unfold bind at ok
  split at ok
  · cases ok
  rename_i critical
  split at ok
  · cases ok
  rename_i kind
  split at ok
  · cases ok
  rename_i size
  split at ok
  · cases ok
  rename_i digest
  split at ok
  · cases ok
  rename_i header decoded
  split at ok
  · cases ok
  rename_i tracker
  split at ok
  · rename_i projection
    cases ok
    simp at kind critical digest tracker
    exact ⟨critical, kind.1, kind.2, Nat.le_of_not_gt size,
      codec.encode_of_decode decoded, digest, tracker,
      matchesPublic_ok projection⟩
  · cases ok

/-- The two body digests commit to their respective encodings, but the row ID
    depends only on the unsigned statement under this election and version. -/
theorem id_eq_of_statement {version : UInt64} {election : Digest} {first second : LogEntry}
    {a b : ByteArray} {x y : BallotHeader}
    (left : bind version election first a = .ok x) (right : bind version election second b = .ok y)
    (same : x.statement = y.statement) : first.id = second.id := by
  apply Subtype.ext
  rw [(bind_ok left).2.2.2.2.2.2.1, (bind_ok right).2.2.2.2.2.2.1]
  simp only [signingInput, same]

/-- Two headers bound to the same entry under the same context agree,
    or the two submitted bodies exhibit a SHA-256 collision. -/
theorem bind_unique {version : UInt64} {election : Digest} {entry : LogEntry}
    {a b : ByteArray} {x y : BallotHeader}
    (first : bind version election entry a = .ok x)
    (second : bind version election entry b = .ok y) :
    x = y ∨ Log.Collide a b := by
  by_cases same : a = b
  · subst b
    rw [first] at second
    exact .inl (Except.ok.inj second)
  · obtain ⟨_, _, _, _, _, ha, _⟩ := bind_ok first
    obtain ⟨_, _, _, _, _, hb, _⟩ := bind_ok second
    exact .inr ⟨same, ha.symm.trans hb⟩

end BallotHeader
end SafeVote.Format2
