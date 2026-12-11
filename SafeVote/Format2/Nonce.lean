import SafeVote.Format2.BallotHeader
import SafeVote.Format2.Suite
import SafeVote.Profile.Scalar256
import SafeVote.Sig.Ecdsa

/-! # Draft format 2 nonce derivation (§§1.5, 3.1, 3.5)

The caller supplies a fresh secret seed and the independently established
ballot digest H_B. No randomness source, seed storage, export or retry policy
is part of this function. The hash input itself contains the seed. Keep it
private. This reference code makes no constant-time claim. -/

namespace SafeVote.Format2.Nonce
open Cbor

/-- Distinct from a public digest even though both occupy 32 bytes. -/
structure Seed where
  bytes : ByteArray
  size : bytes.size = 32

structure Context where
  seed : Seed
  ballot : Digest
  contest : Token

/-- Check lengths and token syntax without including input in a refusal. -/
def Context.ofBytes? (seed ballot : ByteArray) (contest : String) : Option Context :=
  if hs : seed.size = 32 then
    if hb : ballot.size = 32 then
      if hc : isToken contest = true then some ⟨⟨seed, hs⟩, ⟨ballot, hb⟩, ⟨contest, hc⟩⟩
      else none
    else none
  else none

/-- Indices enter verbatim. The limit proof has no caller-selected column. -/
inductive Use where
  | enc (column : UInt64)
  | selU (column : UInt64)
  | selC (column branch : UInt64)
  | selV (column branch : UInt64)
  | limU
  | limC (branch : UInt64)
  | limV (branch : UInt64)
  | text (column chunk : UInt64)

def Use.column : Use → UInt64
  | .enc j | .selU j | .selC j _ | .selV j _ | .text j _ => j
  | .limU | .limC _ | .limV _ => 0

/-- A uint64 index contributes at most 20 decimal digits, with no padding. -/
def Use.label : Use → String
  | .enc _ => "enc"
  | .selU _ => "sel-u"
  | .selC _ t => "sel-c:" ++ toString t.toNat
  | .selV _ t => "sel-v:" ++ toString t.toNat
  | .limU => "lim-u"
  | .limC t => "lim-c:" ++ toString t.toNat
  | .limV t => "lim-v:" ++ toString t.toNat
  | .text _ t => "text:" ++ toString t.toNat

def fields (ctx : Context) (use : Use) : Value :=
  .array [.bytes ctx.seed.bytes, .bytes ctx.ballot.val, .text ctx.contest.val,
    .uint use.column, .text use.label]

def input (ctx : Context) (use : Use) : ByteArray :=
  "sv2/nonce".toUTF8.push 0 ++ Cbor.encode (fields ctx use)

/-- Equality before hashing fixes the seed, ballot context, contest, column
    and exact use token. This says nothing about collisions after hashing. -/
theorem input_fixes_fields {x y : Context} {u v : Use}
    (bound : (Cbor.encode (fields x u)).size < 2 ^ 64)
    (same : input x u = input y v) :
    x = y ∧ u.column = v.column ∧ u.label = v.label := by
  unfold input at same
  have eq := Cbor.encode_injective bound ((ByteArray.append_right_inj _).mp same)
  simp only [fields, Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.text.injEq,
    Value.uint.injEq, and_true] at eq
  obtain ⟨hs, hb, hc, hj, ht⟩ := eq
  refine ⟨?_, hj, ht⟩
  cases x with
  | mk seed ballot contest =>
    cases y with
    | mk seed' ballot' contest' =>
      cases seed
      cases seed'
      cases hs
      cases Subtype.ext hb
      cases Subtype.ext hc
      rfl

private theorem decimal_inj {i j : UInt64} :
    toString i.toNat = toString j.toNat ↔ i = j :=
  Nat.repr_inj.trans UInt64.toNat_inj

/-- The column and the token together determine the constructor and every
    index. Different token families disagree within their first five ASCII
    characters. Within a family, decimal printing is injective. -/
theorem Use.column_label_injective {u v : Use} (col : u.column = v.column)
    (label : u.label = v.label) : u = v := by
  have tag := congrArg String.toList label
  cases u <;> cases v <;> simp [Use.label, String.reduceToList] at tag
  all_goals simp_all only [Use.column, Use.label, String.append_right_inj, decimal_inj]

/-- Distinct nonce requests cannot have identical preimages. Hashes and
    reduced scalars themselves are not claimed to be injective. -/
theorem input_injective {x y : Context} {u v : Use}
    (bound : (Cbor.encode (fields x u)).size < 2 ^ 64)
    (same : input x u = input y v) : x = y ∧ u = v := by
  obtain ⟨ctx, col, label⟩ := input_fixes_fields bound same
  exact ⟨ctx, Use.column_label_injective col label⟩

/-- The two draft hash-to-scalar choices. P-384 point operations and write-in
    embedding are outside this scalar derivation. -/
inductive Suite where
  | int4096
  | p384
  deriving DecidableEq

def Suite.spec : Suite → SuiteSpec
  | .int4096 => SuiteSpec.int4096
  | .p384 => SuiteSpec.p384

def Suite.ofSpec? (s : SuiteSpec) : Option Suite :=
  if s = SuiteSpec.int4096 then some .int4096
  else if s = SuiteSpec.p384 then some .p384
  else none

/-- Matching only the id while changing a width, method or group cannot
    select a derivation. The caller must still authenticate the descriptor. -/
theorem Suite.ofSpec_ok {spec : SuiteSpec} {s : Suite} (h : ofSpec? spec = some s) :
    spec = s.spec := by
  unfold ofSpec? at h
  split at h
  · rename_i same
    cases h
    exact same
  · split at h
    · rename_i same
      cases h
      exact same
    · cases h

def Suite.order : Suite → Nat
  | .int4096 => Profile.q
  | .p384 => Sig.Ecdsa.P384.n

theorem Suite.order_pos (s : Suite) : 0 < s.order := by
  cases s with
  | int4096 => rw [order, Profile.q_value]; decide
  | p384 => decide

def Suite.hash : Suite → ByteArray → ByteArray
  | .int4096 => Profile.sha
  | .p384 => Sig.Sha512.sha512

/-- Keep integer-suite nonces as canonical big-endian bytes until a caller
    explicitly needs their numerical value. -/
def Scalar : Suite → Type
  | .int4096 => Profile.Scalar256
  | .p384 => { n : Nat // n < Suite.p384.order }

def Scalar.val {s : Suite} (x : Scalar s) : Nat :=
  match s with
  | .int4096 => Profile.Scalar256.val x
  | .p384 => x.1

theorem Scalar.property {s : Suite} (x : Scalar s) : x.val < s.order := by
  cases s with
  | int4096 => exact Profile.Scalar256.lt x
  | p384 => exact x.2

def Scalar.ofNat (s : Suite) (n : Nat) (h : n < s.order) : Scalar s :=
  match s with
  | .int4096 => Profile.Scalar256.ofNat n h
  | .p384 => ⟨n, h⟩

@[simp] theorem Scalar.ofNat_val (s : Suite) (n : Nat) (h : n < s.order) :
    (ofNat s n h).val = n := by
  cases s with
  | int4096 => exact Profile.Scalar256.ofNat_val n h
  | p384 => rfl

def Scalar.isZero {s : Suite} (x : Scalar s) : Bool :=
  match s with
  | .int4096 => Profile.Scalar256.isZero x
  | .p384 => x.1 == 0

theorem Scalar.isZero_iff {s : Suite} (x : Scalar s) : x.isZero = true ↔ x.val = 0 := by
  cases s with
  | int4096 => exact Profile.Scalar256.isZero_iff x
  | p384 => exact beq_iff_eq

/-- Reduce the integer suite's SHA-256 digest directly into a 32-byte scalar.
    P-384 still reduces the entire SHA-512 digest as a natural. -/
def derive (s : Suite) (ctx : Context) (use : Use) : Scalar s :=
  match s with
  | .int4096 => Profile.Scalar256.fromDigest (Profile.sha (input ctx use))
      (Hash.Sha256.sha256 (input ctx use)).size_eq
  | .p384 =>
    ⟨Profile.num (Suite.p384.hash (input ctx use)) % Suite.p384.order,
      Nat.mod_lt _ Suite.p384.order_pos⟩

/-- Both implementations give the draft's full big-endian digest modulo
    the suite order, including when the result is zero. -/
theorem derive_eq_reference (s : Suite) (ctx : Context) (use : Use) :
    (derive s ctx use).val = Profile.num (s.hash (input ctx use)) % s.order := by
  cases s with
  | int4096 =>
    exact Profile.Scalar256.fromDigest_val (Profile.sha (input ctx use))
      (Hash.Sha256.sha256 (input ctx use)).size_eq
  | p384 => rfl

/-- Local preparation policy, separate from the draft's exact reduction.
    Zero encryption randomness creates an identity alpha. A zero honest
    proof blinder can reveal the witness. Simulated responses may be zero. -/
def Use.requiresNonzero : Use → Bool
  | .enc _ | .text _ _ | .selU _ | .limU => true
  | .selC _ _ | .selV _ _ | .limC _ | .limV _ => false

def check {s : Suite} (use : Use) (n : Scalar s) : Option (Scalar s) :=
  if use.requiresNonzero && n.isZero then none else some n

def prepare? (s : Suite) (ctx : Context) (use : Use) : Option (Scalar s) :=
  check use (derive s ctx use)

/-- The original reduction and zero policy predict the prepared value,
    including refusal for zero encryption randomness or an honest blinder. -/
theorem prepare_eq_reference (s : Suite) (ctx : Context) (use : Use) :
    (prepare? s ctx use).map Scalar.val =
      let n := Profile.num (s.hash (input ctx use)) % s.order
      if use.requiresNonzero && n == 0 then none else some n := by
  simp only [prepare?, check, Bool.and_eq_true, Scalar.isZero_iff, beq_iff_eq, derive_eq_reference]
  split <;> simp only [Option.map_none, Option.map_some, derive_eq_reference]

/-- The check never changes a scalar or silently picks another seed. -/
theorem prepare_iff {s : Suite} {ctx : Context} {use : Use} {n : Scalar s} :
    prepare? s ctx use = some n ↔
      derive s ctx use = n ∧ (use.requiresNonzero = true → 0 < n.val) := by
  unfold prepare? check
  split
  · rename_i h
    simp only [Bool.and_eq_true, Scalar.isZero_iff] at h
    exact iff_of_false (by simp) (fun ⟨eq, pos⟩ => by
      rw [← eq, h.2] at pos
      exact (Nat.lt_irrefl 0) (pos h.1))
  · rename_i h
    simp only [Bool.and_eq_true, Scalar.isZero_iff, not_and] at h
    exact ⟨fun ok => by
      cases ok
      exact ⟨rfl, fun req => Nat.pos_of_ne_zero (h req)⟩, fun ⟨eq, _⟩ => congrArg some eq⟩

end SafeVote.Format2.Nonce
