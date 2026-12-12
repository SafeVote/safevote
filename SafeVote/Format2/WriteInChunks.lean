import SafeVote.Format2.BallotPart

/-! Integer-suite text layout (§6.7), for a caller with the effective contest
and exact part digest. Openings here are supplied results of separately
verified decryption. This module exposes no admission or tally command. -/
namespace SafeVote.Format2.WriteInChunks
open Cbor

structure Layout where
  options : Nat
  slots : Nat
  maxBytes : Nat

def Layout.width (l : Layout) : Nat := (l.maxBytes + 1) / 2

structure Address where
  slot : Nat
  column : Nat
  chunk : Nat
  deriving DecidableEq, Repr

def Layout.owner (l : Layout) (i : Nat) : Address :=
  ⟨i / l.width, l.options + i / l.width, i % l.width⟩

/-- Flat position is recovered exactly from slot and chunk. -/
theorem owner_position (l : Layout) (i : Nat) :
    (l.owner i).slot * l.width + (l.owner i).chunk = i :=
  Nat.div_add_mod' i l.width

theorem owner_injective (l : Layout) {i j : Nat} (same : l.owner i = l.owner j) : i = j := by
  calc i = (l.owner i).slot * l.width + (l.owner i).chunk := (owner_position l i).symm
       _ = (l.owner j).slot * l.width + (l.owner j).chunk := by rw [same]
       _ = j := owner_position l j

theorem owner_bounds (l : Layout) {i : Nat} (positive : 0 < l.width)
    (inside : i < l.slots * l.width) :
    (l.owner i).slot < l.slots ∧ (l.owner i).chunk < l.width :=
  ⟨(Nat.div_lt_iff_lt_mul positive).mpr inside, Nat.mod_lt _ positive⟩

structure Chunk where
  part : Digest
  owner : Address
  alpha : ByteArray
  beta : ByteArray
  deriving DecidableEq

private def components : Value → Except String (ByteArray × ByteArray)
  | .array [.bytes a, .bytes b] => .ok (a,b)
  | _ => .error "ballot.shape"

private def assign (l : Layout) (part : Digest) (pairs : List (ByteArray × ByteArray)) : List Chunk :=
  pairs.zipIdx.map fun (p,i) => ⟨part, l.owner i, p.1, p.2⟩

private theorem assign_owners (l : Layout) (part : Digest) (pairs : List (ByteArray × ByteArray)) :
    (assign l part pairs).map Chunk.owner = (List.range pairs.length).map l.owner := by
  change (pairs.zipIdx.map _).map Chunk.owner = _
  rw [List.map_map, List.range_eq_range', ← List.zipIdx_map_snd 0 pairs, List.map_map]
  rfl

/-- Start at the canonical, digest-checked part. The declared slot count and
per-slot byte bound must come from the trusted contest, never from the part.
Text ciphertexts carry their indices by position, without wire tags. -/
def bind (shape : ContestShape) (l : Layout) (digest : Digest) (raw : ByteArray) :
    Except String (List Chunk) := do
  let part ← BallotPart.bind shape digest raw
  let .array [_, _, _, _, .array [.array xs]] := part | throw "ballot.shape"
  let pairs ← xs.mapM components
  unless 0 < l.slots && 0 < l.maxBytes && l.options + l.slots == shape.columns &&
      pairs.length == l.slots * l.width do throw "ballot.shape"
  return assign l digest pairs

theorem bind_owners {shape l digest raw chunks} (ok : bind shape l digest raw = .ok chunks) :
    chunks.map Chunk.owner = (List.range (l.slots * l.width)).map l.owner := by
  unfold bind at ok
  cases h : BallotPart.bind shape digest raw with
  | error e => simp [h, Bind.bind, Except.bind] at ok
  | ok value =>
    simp only [h, Bind.bind, Except.bind] at ok
    split at ok
    · rename_i xs
      cases h' : xs.mapM components with
      | error e => simp [h'] at ok
      | ok pairs =>
        simp only [h'] at ok
        split at ok
        · rename_i h
          simp only [Bool.and_eq_true, beq_iff_eq] at h
          cases ok
          rw [assign_owners, h.2]
        · cases ok
    · cases ok

/-- The exact chunk encoding, retaining the order of both ciphertext elements. -/
def Chunk.value (c : Chunk) : Value := .array [.bytes c.alpha, .bytes c.beta]

private def cellValue (p : ByteArray × ByteArray) : Value := .array [.bytes p.1,.bytes p.2]

private theorem components_value {v : Value} {p : ByteArray × ByteArray}
    (read : components v = .ok p) : cellValue p = v := by
  unfold components at read
  split at read <;> cases read
  rfl

private theorem components_values {xs : List Value} {pairs}
    (read : xs.mapM components = .ok pairs) : pairs.map cellValue = xs := by
  induction xs generalizing pairs with
  | nil => cases read; rfl
  | cons x xs ih =>
    rw [List.mapM_cons] at read
    cases h : components x with
    | error e => simp [h, Bind.bind, Except.bind] at read
    | ok p =>
      cases t : xs.mapM components with
      | error e => simp [h,t,Bind.bind,Except.bind] at read
      | ok ps =>
        simp only [h,t,Bind.bind,Except.bind, Pure.pure, Except.pure, Except.ok.injEq] at read
        cases read
        simp [components_value h,ih t]

private theorem assign_values (l : Layout) (digest : Digest) (pairs : List (ByteArray × ByteArray)) :
    (assign l digest pairs).map Chunk.value = pairs.map cellValue := by
  change (pairs.zipIdx.map _).map _ = _
  rw [List.map_map, ←List.zipIdx_map_fst 0 pairs, List.map_map]
  simp [Function.comp_def, Chunk.value, cellValue]

/-- Every chunk retains the supplied digest. Encoding its two coordinates in
    source order reproduces the full text field of the bound ballot part. -/
theorem bind_values {shape l digest raw chunks} (ok : bind shape l digest raw = .ok chunks) :
    ∃ a b c d, BallotPart.bind shape digest raw =
      .ok (.array [a,b,c,d,.array [.array (chunks.map Chunk.value)]]) ∧
      ∀ chunk ∈ chunks, chunk.part = digest := by
  unfold bind at ok
  cases h : BallotPart.bind shape digest raw with
  | error e => simp [h,Bind.bind,Except.bind] at ok
  | ok value =>
    simp only [h,Bind.bind,Except.bind] at ok
    split at ok
    · rename_i a b c d xs
      cases parsed : xs.mapM components with
      | error e => simp [parsed] at ok
      | ok pairs =>
        simp only [parsed] at ok
        split at ok
        · cases ok
          refine ⟨a,b,c,d,?_,?_⟩
          · rw [assign_values, components_values parsed]
          · intro chunk inside
            obtain ⟨_,_,rfl⟩ := List.mem_map.mp inside
            rfl
        · cases ok
    · cases ok

theorem bind_unique {shape l digest raw chunks} (ok : bind shape l digest raw = .ok chunks) :
    (chunks.map Chunk.owner).Nodup := by
  rw [bind_owners ok]
  exact List.Pairwise.map _ (fun _ _ ne same => ne (owner_injective l same)) List.nodup_range

/-- One slot in full. A missing discrete log in 0..65535, bad padding or
ill-formed text makes just this name undecodable. Empty text is some "". -/
def decodeName (limit : Nat) (words : List (Option UInt16)) : Option String := do
  let mut padded := false
  let mut data := ByteArray.empty
  for word in words do
    let some x := word | none
    for b in [(x >>> 8).toUInt8, x.toUInt8] do
      if b == 0 then padded := true
      else
        guard (!padded && data.size < limit)
        data := data.push b
  let text ← String.fromUTF8? data
  guard (isPlain text)
  return text

/-- Linear pass over each nonempty slot. `assignments` and the authenticated
ciphertexts have already been compared in full, including their lengths. -/
private def names (width limit : Nat) (words : List (Option UInt16)) :
    Nat → List (Option String) → List (Option String)
  | 0, acc => acc.reverse
  | slots + 1, acc =>
    names width limit (words.drop width) slots (decodeName limit (words.take width) :: acc)

/-- Reject a missing, repeated, swapped or foreign assignment before opening
any slot. The quantity paired with each ciphertext is supplied by the caller
after checking shares and matching the resulting group element to a word. -/
def reconstruct (shape : ContestShape) (l : Layout) (digest : Digest) (raw : ByteArray)
    (assignments : List (Chunk × Option UInt16)) : Except String (List (Option String)) := do
  let expected ← bind shape l digest raw
  unless assignments.map Prod.fst = expected do throw "tally.opened"
  return names l.width l.maxBytes (assignments.map Prod.snd) l.slots []

theorem reconstruct_exact {shape l digest raw assignments result}
    (ok : reconstruct shape l digest raw assignments = .ok result) :
    bind shape l digest raw = .ok (assignments.map Prod.fst) := by
  unfold reconstruct at ok
  cases h : bind shape l digest raw with
  | error e => simp [h, Bind.bind, Except.bind] at ok
  | ok chunks =>
    simp only [h, Bind.bind, Except.bind] at ok
    split at ok
    · rename_i same
      simp_all
    · cases ok

end SafeVote.Format2.WriteInChunks
