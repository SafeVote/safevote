import SafeVote.Cbor.Theorems

/-! # Typed codecs

A `Codec α` says how values of the type `α` are written as data and read
back, and carries the proof that reading is the inverse of writing in both
directions. The bounds of a schema live in the type: a text of at most 64 bytes
is a `Text 64`, so the laws hold for every value and the encoder has nothing to
refuse.

The codecs follow the conventions of chapter 2 of the format 2 specification. A
boolean is the integer 0 or 1. An optional value is an array of no item or one.
An enumeration is one of a list of texts. A token is 1 to 64 bytes of ASCII
letters, digits and `-`, `.`, `_`, `:`. Other text has no C0 or C1 control
character. A record is an array with one item for each field in order. A choice
uses a token in that array to select the fields that follow it. A row is
`[type, version, body]` and its codec is chosen by the first two. A structure
of one's own gets its codec from a tuple with `iso`, whose two obligations are
closed by `rfl`. -/

namespace SafeVote.Cbor

/-! ## The text rules -/

/-- A C0 or C1 control character: U+0000 to U+001F, or U+0080 to U+009F. -/
def isControl (c : Char) : Bool :=
  c.toNat < 32 || (128 ≤ c.toNat && c.toNat < 160)

/-- Text with no C0 or C1 control character. -/
def isPlain (s : String) : Bool :=
  s.toList.all fun c => !isControl c

/-- Whether `p` holds of each of the `count` bytes from `pos`. -/
def allBytes (p : UInt8 → Bool) (bs : ByteArray) : (count pos : Nat) → Bool
  | 0, _ => true
  | count + 1, pos => p (byte bs pos) && allBytes p bs count (pos + 1)

/-- A byte a token may have: an ASCII letter or digit, or one of `-`, `.`, `_`, `:`. -/
def tokenByte (b : UInt8) : Bool :=
  (48 ≤ b && b ≤ 57) || (65 ≤ b && b ≤ 90) || (97 ≤ b && b ≤ 122) ||
    b == 45 || b == 46 || b == 95 || b == 58

/-- Compare all six ASCII classes using byte operations. Subtracting a
    lower bound wraps on bytes below it, placing them outside that range.
    A private option identifier also passes through this shared codec. -/
def tokenClass (b : UInt8) : Bool :=
  let digit := (decide (b - 48 ≤ 9)).toUInt8
  let upper := (decide (b - 65 ≤ 25)).toUInt8
  let lower := (decide (b - 97 ≤ 25)).toUInt8
  let dashDot := (decide (b - 45 ≤ 1)).toUInt8
  (digit ||| upper ||| lower ||| dashDot ||| (b == 95).toUInt8 ||| (b == 58).toUInt8) == 1

@[csimp] theorem tokenByte_eq_class : tokenByte = tokenClass := by
  funext b
  symm
  have hb : b.toNat < 256 := b.toNat_lt
  have join (x y : Bool) : (x.toUInt8 ||| y.toUInt8) = (x || y).toUInt8 := by
    cases x <;> cases y <;> decide
  have one (x : Bool) : (x.toUInt8 == 1) = x := by cases x <;> decide
  simp only [tokenClass, tokenByte, join, one]
  have d : decide (b - 48 ≤ 9) = (decide (48 ≤ b) && decide (b ≤ 57)) := by
    apply Bool.eq_iff_iff.mpr
    simp [UInt8.le_iff_toNat_le, UInt8.toNat_sub]
    omega
  have u : decide (b - 65 ≤ 25) = (decide (65 ≤ b) && decide (b ≤ 90)) := by
    apply Bool.eq_iff_iff.mpr
    simp [UInt8.le_iff_toNat_le, UInt8.toNat_sub]
    omega
  have l : decide (b - 97 ≤ 25) = (decide (97 ≤ b) && decide (b ≤ 122)) := by
    apply Bool.eq_iff_iff.mpr
    simp [UInt8.le_iff_toNat_le, UInt8.toNat_sub]
    omega
  have p : decide (b - 45 ≤ 1) = ((b == 45) || (b == 46)) := by
    apply Bool.eq_iff_iff.mpr
    simp [UInt8.le_iff_toNat_le, UInt8.toNat_sub, ← UInt8.toNat_inj]
    omega
  simp only [d, u, l, p, Bool.or_assoc]

/-- A token: 1 to 64 such bytes. -/
def isToken (s : String) : Bool :=
  1 ≤ s.utf8ByteSize && s.utf8ByteSize ≤ 64 && allBytes tokenByte s.toUTF8 s.utf8ByteSize 0

/-- Text of at most `max` bytes of UTF-8 with no control character. -/
abbrev Text (max : Nat) : Type := { s : String // isPlain s = true ∧ s.utf8ByteSize ≤ max }

/-- An identifier: the type of a row, a value of an enumeration, the id of an element. -/
abbrev Token : Type := { s : String // isToken s = true }

/-- The token a text is. The proof is by evaluation for a text written out. -/
def Token.of (s : String) (h : isToken s = true := by decide) : Token := ⟨s, h⟩

/-! ## Codecs -/

/-- How values of a type are written as data and read back. -/
structure Codec (α : Type) where
  /-- The data that stands for a value. -/
  enc : α → Value
  /-- The value that data stands for, or why it stands for none. -/
  dec : Value → Except Refusal α
  /-- Reading what was written returns the value. -/
  dec_enc : ∀ a, dec (enc a) = .ok a
  /-- Data that reads as a value is what writing that value gives. -/
  enc_dec : ∀ v a, dec v = .ok a → enc a = v

namespace Codec

variable {α β : Type}

/-- Different values are written as different data. -/
theorem enc_injective (c : Codec α) {a b : α} (h : c.enc a = c.enc b) : a = b := by
  have ha := c.dec_enc a
  rw [h, c.dec_enc b] at ha
  exact (Except.ok.inj ha).symm

/-- One value is read from one piece of data only. -/
theorem dec_injective (c : Codec α) {v w : Value} {a : α} (hv : c.dec v = .ok a)
    (hw : c.dec w = .ok a) : v = w := by
  rw [← c.enc_dec v a hv, ← c.enc_dec w a hw]

/-! ## Scalars -/

/-- Any unsigned integer below 2^64. -/
def uint64 : Codec UInt64 where
  enc n := .uint n
  dec
    | .uint n => .ok n
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v a h := by
    cases v with
    | uint n => cases h; rfl
    | _ => cases h

/-- An unsigned integer from `lo` to `hi`. -/
def uint (lo hi : Nat) (hhi : hi < 2 ^ 64 := by decide) :
    Codec { n : Nat // lo ≤ n ∧ n ≤ hi } where
  enc n := .uint (UInt64.ofNat n.val)
  dec
    | .uint u =>
      if h : lo ≤ u.toNat ∧ u.toNat ≤ hi then .ok ⟨u.toNat, h⟩ else .error .outOfRange
    | _ => .error .wrongType
  dec_enc n := by
    have hval : (UInt64.ofNat n.val).toNat = n.val := by
      rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt (Nat.lt_of_le_of_lt n.property.2 hhi)]
    simp only [hval, n.property, and_self, ↓reduceDIte]
  enc_dec v a h := by
    cases v with
    | uint u =>
      simp only at h
      split at h
      · cases h
        simp only [UInt64.ofNat_toNat]
      · cases h
    | _ => cases h

/-- False or true: the integer 0 or 1. -/
def bool : Codec Bool where
  enc b := .uint (if b then 1 else 0)
  dec
    | .uint n => if n = 0 then .ok false else if n = 1 then .ok true else .error .outOfRange
    | _ => .error .wrongType
  dec_enc b := by
    cases b <;> rfl
  enc_dec v a h := by
    cases v with
    | uint n =>
      simp only at h
      split at h
      · rename_i h0
        cases h
        simp only [h0, Bool.false_eq_true, ↓reduceIte]
      · split at h
        · rename_i h1
          cases h
          simp only [h1, ↓reduceIte]
        · cases h
    | _ => cases h

/-- A byte string of exactly `n` bytes. -/
def bytes (n : Nat) : Codec { b : ByteArray // b.size = n } where
  enc b := .bytes b.val
  dec
    | .bytes b => if h : b.size = n then .ok ⟨b, h⟩ else .error .wrongLength
    | _ => .error .wrongType
  dec_enc b := by
    simp only [b.property, ↓reduceDIte]
  enc_dec v a h := by
    cases v with
    | bytes b =>
      simp only at h
      split at h
      · cases h; rfl
      · cases h
    | _ => cases h

/-- A byte string of at most `max` bytes. -/
def bytesUpTo (max : Nat) : Codec { b : ByteArray // b.size ≤ max } where
  enc b := .bytes b.val
  dec
    | .bytes b => if h : b.size ≤ max then .ok ⟨b, h⟩ else .error .wrongLength
    | _ => .error .wrongType
  dec_enc b := by
    simp only [b.property, ↓reduceDIte]
  enc_dec v a h := by
    cases v with
    | bytes b =>
      simp only at h
      split at h
      · cases h; rfl
      · cases h
    | _ => cases h

/-- Text of at most `max` bytes of UTF-8 with no control character. A control
    character is refused before the length is looked at. -/
def text (max : Nat) : Codec (Text max) where
  enc s := .text s.val
  dec
    | .text s =>
      if hplain : isPlain s = true then
        if hmax : s.utf8ByteSize ≤ max then .ok ⟨s, hplain, hmax⟩ else .error .wrongLength
      else .error .controlChar
    | _ => .error .wrongType
  dec_enc s := by
    simp only [s.property.1, s.property.2, ↓reduceDIte]
  enc_dec v a h := by
    cases v with
    | text s =>
      simp only at h
      split at h
      · split at h
        · cases h; rfl
        · cases h
      · cases h
    | _ => cases h

/-- A token. -/
def token : Codec Token where
  enc s := .text s.val
  dec
    | .text s => if h : isToken s = true then .ok ⟨s, h⟩ else .error .token
    | _ => .error .wrongType
  dec_enc s := by
    simp only [s.property, ↓reduceDIte]
  enc_dec v a h := by
    cases v with
    | text s =>
      simp only at h
      split at h
      · cases h; rfl
      · cases h
    | _ => cases h

/-- The first of `all` whose name is `s`. -/
def named (name : α → String) (s : String) : List α → Option α
  | [] => none
  | a :: rest => if name a = s then some a else named name s rest

theorem named_name {name : α → String} {all : List α} (hdistinct : (all.map name).Nodup)
    {a : α} (ha : a ∈ all) : named name (name a) all = some a := by
  induction all with
  | nil => cases ha
  | cons x rest ih =>
    rw [List.map_cons, List.nodup_cons] at hdistinct
    rw [named]
    cases ha with
    | head => simp only [↓reduceIte]
    | tail _ hrest =>
      have hne : name x ≠ name a := fun heq =>
        hdistinct.1 (heq ▸ List.mem_map_of_mem hrest)
      simp only [hne, ↓reduceIte]
      exact ih hdistinct.2 hrest

theorem name_named {name : α → String} {all : List α} {s : String} {a : α}
    (h : named name s all = some a) : name a = s := by
  induction all with
  | nil => cases h
  | cons x rest ih =>
    rw [named] at h
    split at h
    · rename_i hx
      cases h
      exact hx
    · exact ih h

/-- An enumeration: each value of `all` is written as its name. The list has
    every value and no name twice; both are shown by evaluation for a type
    whose cases are written out. -/
def enumeration (all : List α) (name : α → String)
    (hcomplete : ∀ a, a ∈ all := by intro a; cases a <;> decide)
    (hdistinct : (all.map name).Nodup := by decide) : Codec α where
  enc a := .text (name a)
  dec
    | .text s =>
      match named name s all with
      | some a => .ok a
      | none => .error .unknownValue
    | _ => .error .wrongType
  dec_enc a := by
    simp only [named_name hdistinct (hcomplete a)]
  enc_dec v a h := by
    cases v with
    | text s =>
      simp only at h
      split at h
      · rename_i b hb
        cases h
        simp only [name_named hb]
      · cases h
    | _ => cases h

/-! ## Lists and optional values -/

/-- Reads each item in order and stops at the first refusal. -/
def readAll (dec : Value → Except Refusal α) :
    List Value → Array α → Except Refusal (Array α)
  | [], acc => .ok acc
  | v :: vs, acc =>
    match dec v with
    | .error e => .error e
    | .ok a => readAll dec vs (acc.push a)

theorem readAll_enc (c : Codec α) (xs : List α) (acc : Array α) :
    readAll c.dec (xs.map c.enc) acc = .ok (acc ++ xs.toArray) := by
  induction xs generalizing acc with
  | nil => simp [readAll]
  | cons x xs ih => simp [readAll, c.dec_enc, ih]

theorem enc_readAll (c : Codec α) {vs : List Value} {acc found : Array α}
    (h : readAll c.dec vs acc = .ok found) :
    ∃ xs, found.toList = acc.toList ++ xs ∧ xs.map c.enc = vs := by
  induction vs generalizing acc with
  | nil =>
    rw [readAll] at h
    cases h
    exact ⟨[], (List.append_nil _).symm, rfl⟩
  | cons v vs ih =>
    rw [readAll] at h
    split at h
    · cases h
    · rename_i a ha
      obtain ⟨xs, hfound, hmap⟩ := ih h
      refine ⟨a :: xs, ?_, ?_⟩
      · rw [hfound, Array.toList_push, List.append_assoc]
        rfl
      · rw [List.map_cons, hmap, c.enc_dec v a ha]

/-- A list of `lo` to `hi` items, written as an array. The number of items is
    looked at before any of them is read. -/
def list (c : Codec α) (lo hi : Nat) :
    Codec { xs : List α // lo ≤ xs.length ∧ xs.length ≤ hi } where
  enc xs := .array (xs.val.map c.enc)
  dec
    | .array vs =>
      if hcount : lo ≤ vs.length ∧ vs.length ≤ hi then
        match hread : readAll c.dec vs #[] with
        | .error e => .error e
        | .ok found => .ok ⟨found.toList, by
            obtain ⟨xs, hfound, hmap⟩ := enc_readAll c hread
            have hlength : xs.length = vs.length := by rw [← hmap, List.length_map]
            rw [hfound, show (#[] : Array α).toList = [] from rfl, List.nil_append, hlength]
            exact hcount⟩
      else .error .wrongLength
    | _ => .error .wrongType
  dec_enc xs := by
    have hcount : lo ≤ (xs.val.map c.enc).length ∧ (xs.val.map c.enc).length ≤ hi := by
      rw [List.length_map]
      exact xs.property
    simp only [hcount, and_self, ↓reduceDIte]
    split
    · rename_i e hread
      rw [readAll_enc] at hread
      cases hread
    · rename_i found hread
      rw [readAll_enc] at hread
      cases hread
      simp
  enc_dec v a h := by
    cases v with
    | array vs =>
      simp only at h
      split at h
      · split at h
        · cases h
        · rename_i found hread
          cases h
          obtain ⟨xs, hfound, hmap⟩ := enc_readAll c hread
          simp only [hfound, List.nil_append, hmap]
      · cases h
    | _ => cases h

/-- A value that may be absent: an array of no item, or of the one. -/
def option (c : Codec α) : Codec (Option α) where
  enc
    | none => .array []
    | some a => .array [c.enc a]
  dec
    | .array [] => .ok none
    | .array [v] =>
      match c.dec v with
      | .error e => .error e
      | .ok a => .ok (some a)
    | .array _ => .error .wrongLength
    | _ => .error .wrongType
  dec_enc a := by
    cases a with
    | none => rfl
    | some a => simp only [c.dec_enc]
  enc_dec v a h := by
    split at h
    · cases h
      rfl
    · rename_i w
      split at h
      · cases h
      · rename_i x hx
        cases h
        simp only [c.enc_dec w x hx]
    · cases h
    · cases h

end Codec

/-! ## Records -/

/-- How a value is written as a run of items in an array: the fields of a record. -/
structure Fields (α : Type) where
  /-- The items that stand for a value. -/
  enc : α → List Value
  /-- The value that a run of items stands for. -/
  dec : List Value → Except Refusal α
  /-- Reading what was written returns the value. -/
  dec_enc : ∀ a, dec (enc a) = .ok a
  /-- Items that read as a value are what writing that value gives. -/
  enc_dec : ∀ vs a, dec vs = .ok a → enc a = vs

namespace Fields

variable {α β : Type}

/-- No more fields. -/
def nil : Fields Unit where
  enc _ := []
  dec
    | [] => .ok ()
    | _ :: _ => .error .wrongLength
  dec_enc _ := rfl
  enc_dec vs a h := by
    cases vs with
    | nil => rfl
    | cons v vs => cases h

/-- A field, then the rest. -/
def field (c : Codec α) (rest : Fields β) : Fields (α × β) where
  enc a := c.enc a.1 :: rest.enc a.2
  dec
    | [] => .error .wrongLength
    | v :: vs =>
      match c.dec v with
      | .error e => .error e
      | .ok a =>
        match rest.dec vs with
        | .error e => .error e
        | .ok b => .ok (a, b)
  dec_enc a := by
    simp only [c.dec_enc, rest.dec_enc]
  enc_dec vs a h := by
    cases vs with
    | nil => cases h
    | cons v vs =>
      simp only at h
      split at h
      · cases h
      · rename_i x hx
        split at h
        · cases h
        · rename_i y hy
          cases h
          simp only [c.enc_dec v x hx, rest.enc_dec vs y hy]

end Fields

/-- A record: an array with the items of its fields in order. The fields are
    read in order and the first refusal is the answer; an array with too few or
    too many items is refused where it runs out or where the fields do. -/
def Codec.record {α : Type} (fields : Fields α) : Codec α where
  enc a := .array (fields.enc a)
  dec
    | .array vs => fields.dec vs
    | _ => .error .wrongType
  dec_enc a := fields.dec_enc a
  enc_dec v a h := by
    cases v with
    | array vs =>
      simp only at h
      simp only [fields.enc_dec vs a h]
    | _ => cases h

/-! ## Disjoint alternatives -/

/-- A table dispatches on a key before reading the corresponding payload.
    Rows use a type and version. Inside a record a token selects the remaining
    fields. Both use the same proof that their alternatives are disjoint. -/
structure Alternatives (Key Body α : Type) where
  /-- The keys the reader knows. -/
  keys : List Key
  /-- The key a value is written under. -/
  key : α → Key
  /-- The payload that stands for a value under its key. -/
  body : α → Body
  /-- The value a payload stands for under a key. -/
  dec : Key → Body → Except Refusal α
  /-- Every value is written under a known key. -/
  key_mem : ∀ a, key a ∈ keys
  /-- Reading what was written returns the value. -/
  dec_enc : ∀ a, dec (key a) (body a) = .ok a
  /-- Accepted keys and payloads are exactly what writing the value gives. -/
  enc_dec : ∀ k v a, dec k v = .ok a → key a = k ∧ body a = v

namespace Alternatives

variable {Key Body α β : Type} [DecidableEq Key]

/-- A single alternative with its payload codec's two inverse laws. -/
def one (tag : Key) (unknown : Refusal) (write : α → Body) (read : Body → Except Refusal α)
    (roundTrip : ∀ a, read (write a) = .ok a)
    (canonical : ∀ v a, read v = .ok a → write a = v) : Alternatives Key Body α where
  keys := [tag]
  key _ := tag
  body := write
  dec k v := if k = tag then read v else .error unknown
  key_mem _ := List.mem_singleton.mpr rfl
  dec_enc a := by simp only [↓reduceIte, roundTrip]
  enc_dec k v a h := by
    split at h
    · rename_i hk
      exact ⟨hk.symm, canonical v a h⟩
    · cases h

/-- Dispatch by key only. A failing payload is never retried as another case. -/
def or (first : Alternatives Key Body α) (second : Alternatives Key Body β)
    (hdisjoint : ∀ k ∈ second.keys, k ∉ first.keys) : Alternatives Key Body (α ⊕ β) where
  keys := first.keys ++ second.keys
  key
    | .inl a => first.key a
    | .inr b => second.key b
  body
    | .inl a => first.body a
    | .inr b => second.body b
  dec k v :=
    if k ∈ first.keys then
      match first.dec k v with
      | .error e => .error e
      | .ok a => .ok (.inl a)
    else
      match second.dec k v with
      | .error e => .error e
      | .ok b => .ok (.inr b)
  key_mem
    | .inl a => List.mem_append_left _ (first.key_mem a)
    | .inr b => List.mem_append_right _ (second.key_mem b)
  dec_enc
    | .inl a => by
      simp only [first.key_mem a, ↓reduceIte, first.dec_enc]
    | .inr b => by
      simp only [hdisjoint _ (second.key_mem b), ↓reduceIte, second.dec_enc]
  enc_dec k v x h := by
    split at h
    · split at h
      · cases h
      · rename_i a ha
        cases h
        exact first.enc_dec k v a ha
    · split at h
      · cases h
      · rename_i b hb
        cases h
        exact second.enc_dec k v b hb

end Alternatives

/-! ## Choices inside a record -/

/-- A token selects a run of fields in the same array. -/
abbrev Choices (α : Type) := Alternatives Token (List Value) α

namespace Choices

variable {α β : Type}

/-- One tag followed by exactly the fields of that alternative. -/
def one (tag : String) (fields : Fields α) (htag : isToken tag = true := by decide) :
    Choices α :=
  Alternatives.one ⟨tag, htag⟩ .unknownValue fields.enc fields.dec fields.dec_enc fields.enc_dec

/-- Join alternatives only when no token names two cases. -/
def or (first : Choices α) (second : Choices β)
    (hdisjoint : ∀ k ∈ second.keys, k ∉ first.keys := by decide) : Choices (α ⊕ β) :=
  Alternatives.or first second hdisjoint

end Choices

/-- A tagged choice at the current field. Common fields can precede it with
    `Fields.field`. Each alternative describes the rest of the record, with no
    extra array around the payload. -/
def Fields.choice {α : Type} (table : Choices α) : Fields α where
  enc a := .text (table.key a).val :: table.body a
  dec
    | [] => .error .wrongLength
    | .text tag :: vs =>
      if htag : isToken tag = true then
        if ⟨tag, htag⟩ ∈ table.keys then table.dec ⟨tag, htag⟩ vs
        else .error .unknownValue
      else .error .token
    | _ :: _ => .error .wrongType
  dec_enc a := by
    simp only [(table.key a).property, ↓reduceDIte, Subtype.eta,
      table.key_mem a, ↓reduceIte, table.dec_enc]
  enc_dec vs a h := by
    split at h
    · cases h
    · split at h
      · split at h
        · obtain ⟨hkey, hbody⟩ := table.enc_dec _ _ _ h
          simp only [hkey, hbody]
        · cases h
      · cases h
    · cases h

/-! ## Rows -/

/-- Row types and versions paired with their body codecs. -/
abbrev Rows (α : Type) := Alternatives (Token × UInt64) Value α

namespace Rows

variable {α β : Type}

/-- One kind of row. -/
def one (type : String) (version : UInt64) (c : Codec α)
    (htype : isToken type = true := by decide) : Rows α :=
  Alternatives.one (⟨type, htype⟩, version) .unknownRow c.enc c.dec c.dec_enc c.enc_dec

/-- The kinds of one table and then those of another. No type and version may
    be in both. -/
def or (first : Rows α) (second : Rows β)
    (hdisjoint : ∀ k ∈ second.keys, k ∉ first.keys := by decide) : Rows (α ⊕ β) :=
  Alternatives.or first second hdisjoint

end Rows

namespace Codec

variable {α β : Type}

/-- A row: `[type, version, body]`, with the codec of the body chosen by the
    type and the version. The type must be a token. A type, or a version of it,
    that no kind has is refused as an unknown row; a reader that may skip such
    a row does so on that answer. -/
def rows (table : Rows α) : Codec α where
  enc a := .array [.text (table.key a).1.val, .uint (table.key a).2, table.body a]
  dec
    | .array [.text type, .uint version, body] =>
      if htype : isToken type = true then
        if (⟨type, htype⟩, version) ∈ table.keys then
          table.dec (⟨type, htype⟩, version) body
        else .error .unknownRow
      else .error .token
    | .array [_, _, _] => .error .wrongType
    | .array _ => .error .wrongLength
    | _ => .error .wrongType
  dec_enc a := by
    simp only [(table.key a).1.property, ↓reduceDIte, Subtype.eta, Prod.eta,
      table.key_mem a, ↓reduceIte, table.dec_enc]
  enc_dec v a h := by
    split at h
    · rename_i type version body
      split at h
      · split at h
        · obtain ⟨hkey, hbody⟩ := table.enc_dec _ _ _ h
          simp only [hkey, hbody]
        · cases h
      · cases h
    · cases h
    · cases h
    · cases h

/-- The codec of a type that is another type under a different name: a
    structure and the tuple of its fields, or a type with cases and the sum of
    its cases. The two obligations say that the renaming loses nothing. -/
def iso (c : Codec α) (wrap : α → β) (unwrap : β → α)
    (wrap_unwrap : ∀ b, wrap (unwrap b) = b := by intro _; rfl)
    (unwrap_wrap : ∀ a, unwrap (wrap a) = a := by intro _; rfl) : Codec β where
  enc b := c.enc (unwrap b)
  dec v :=
    match c.dec v with
    | .error e => .error e
    | .ok a => .ok (wrap a)
  dec_enc b := by
    simp only [c.dec_enc, wrap_unwrap]
  enc_dec v b h := by
    split at h
    · cases h
    · rename_i a ha
      cases h
      rw [unwrap_wrap, c.enc_dec v a ha]

/-! ## Bytes -/

/-- The bytes that stand for a value. -/
def encode (c : Codec α) (a : α) : ByteArray := Cbor.encode (c.enc a)

/-- Reads a value from the whole input. -/
def decode (c : Codec α) (limits : Limits) (bs : ByteArray) : Except Refusal α :=
  match Cbor.decode limits bs with
  | .error e => .error e
  | .ok v => c.dec v

/-- Reads a value from the front of the input and returns the rest. -/
def decodePrefix (c : Codec α) (limits : Limits) (bs : ByteArray) :
    Except Refusal (α × ByteArray) :=
  match Cbor.decodePrefix limits bs with
  | .error e => .error e
  | .ok (v, rest) =>
    match c.dec v with
    | .error e => .error e
    | .ok a => .ok (a, rest)

/-- Round trip. Reading the bytes of a value within the limits returns the value. -/
theorem decode_encode (c : Codec α) {limits : Limits} (hlimit : limits.size < 2 ^ 64) (a : α)
    (hdepth : (c.enc a).depth ≤ limits.depth) (hsize : (c.encode a).size ≤ limits.size) :
    c.decode limits (c.encode a) = .ok a := by
  unfold decode encode
  rw [Cbor.decode_encode hlimit hdepth hsize]
  exact c.dec_enc a

/-- Uniqueness. Bytes that read as a value are the bytes of that value. -/
theorem encode_of_decode (c : Codec α) {limits : Limits} {bs : ByteArray} {a : α}
    (h : c.decode limits bs = .ok a) : bs = c.encode a := by
  unfold decode at h
  split at h
  · cases h
  · rename_i v hv
    rw [Cbor.encode_of_decode hv, encode, c.enc_dec v a h]

/-- Different values have different bytes. -/
theorem encode_injective (c : Codec α) {a b : α} (hsize : (c.encode a).size < 2 ^ 64)
    (h : c.encode a = c.encode b) : a = b :=
  c.enc_injective (Cbor.encode_injective hsize h)

/-- One input, one value. Two readers that accept the same bytes, each under
    limits of its own, read the same value. A digest of accepted bytes therefore
    commits to exactly one value of the type. -/
theorem decode_agree (c : Codec α) {first second : Limits} (hlimit : first.size < 2 ^ 64)
    {bs : ByteArray} {a b : α} (ha : c.decode first bs = .ok a)
    (hb : c.decode second bs = .ok b) : a = b := by
  have hfirst := c.encode_of_decode ha
  have hsecond := c.encode_of_decode hb
  unfold decode at ha
  split at ha
  · cases ha
  · rename_i v hv
    have hsize := (Cbor.decode_ok hv).2.2
    rw [hfirst] at hsize hsecond
    exact c.encode_injective (by omega) hsecond

/-- What the prefix reader accepted. The input is the bytes of the value it
    returned followed by the rest it returned. -/
theorem decodePrefix_ok (c : Codec α) {limits : Limits} {bs rest : ByteArray} {a : α}
    (h : c.decodePrefix limits bs = .ok (a, rest)) : bs = c.encode a ++ rest := by
  unfold decodePrefix at h
  split at h
  · cases h
  · rename_i v tail hv
    split at h
    · cases h
    · rename_i x hx
      cases h
      rw [(Cbor.decodePrefix_ok hv).1, encode, c.enc_dec v a hx]

/-- The prefix reader reads the bytes of a value within the limits from the
    front of any input and returns what follows them. -/
theorem decodePrefix_encode (c : Codec α) {limits : Limits} (hlimit : limits.size < 2 ^ 64)
    (a : α) (rest : ByteArray) (hdepth : (c.enc a).depth ≤ limits.depth)
    (hsize : (c.encode a).size ≤ limits.size) :
    c.decodePrefix limits (c.encode a ++ rest) = .ok (a, rest) := by
  unfold decodePrefix encode
  rw [(Cbor.decodePrefix_iff hlimit).mpr ⟨rfl, hdepth, hsize⟩]
  simp only [c.dec_enc]

end Codec

end SafeVote.Cbor
