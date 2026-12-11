import SafeVote.Cbor.NodeBounds
import SafeVote.Format2.BallotHeader

/-! # Format 2 ballot part binding

The caller supplies the independently checked style at this log position.
This layer checks framing and dimensions. A successful result still needs
credential, group-membership and proof checks before admission. -/

namespace SafeVote.Format2

open Cbor
open Profile (sha)

/-- Dimensions derived from the effective definition for a `dl` contest.
    The column count includes write-in slots. The text count is the number
    of additional ciphertexts over all slots, zero for ordinary choices. -/
structure ContestShape where
  id : Token
  columns : Nat
  bound : Nat
  votesAllowed : Nat
  ranked : Bool
  textCiphertexts : Nat

structure BallotStyle where
  id : Token
  contests : List ContestShape
  unique : (contests.map ContestShape.id).Nodup

namespace BallotPart

def maxBytes : Nat := 16 * 1024 * 1024

/-- Ordered equality is intentional. A set comparison would accept swapped
    contests, and a zip alone would silently drop extra or missing parts. -/
def checkStyle (style : BallotStyle) (header : BallotHeader) : Except String Unit :=
  if header.styleId = style.id ∧ header.parts.val.map Prod.fst = style.contests.map ContestShape.id
  then .ok () else .error "ballot.style"

theorem checkStyle_ok {style : BallotStyle} {header : BallotHeader}
    (ok : checkStyle style header = .ok ()) :
    header.styleId = style.id ∧ header.parts.val.map Prod.fst = style.contests.map ContestShape.id ∧
    (header.parts.val.map Prod.fst).Nodup := by
  unfold checkStyle at ok
  split at ok
  · rename_i h
    exact ⟨h.1, h.2, h.2.symm ▸ style.unique⟩
  · cases ok

private def pair : Value → Bool
  | .array [.bytes _, .bytes _] => true
  | _ => false

private def branches (bound : Nat) : Value → Bool
  | .array xs => xs.length == bound + 1 && xs.all pair
  | _ => false

private def limitOK (s : ContestShape) : Value → Bool
  | .array [] => s.ranked || s.columns * s.bound ≤ s.votesAllowed
  | .array [proof] => !s.ranked && s.votesAllowed < s.columns * s.bound &&
      branches s.votesAllowed proof
  | _ => false

private def textOK (s : ContestShape) : Value → Bool
  | .array [] => s.textCiphertexts == 0
  | .array [.array xs] => 0 < s.textCiphertexts && xs.length == s.textCiphertexts && xs.all pair
  | _ => false

/-- Check the structural conditions of §§6.1 and 6.3–6.7. The byte strings
    are opaque at this stage, even a correctly shaped proof may be false. -/
def inspect (s : ContestShape) : Value → Except String Unit
  | .array [.text name, .array columns, .array proofs, limit, text] =>
    if name ≠ s.id.val then .error "ballot.part"
    else if columns.length ≠ s.columns then .error "ballot.column-count"
    else if s.columns > 0 && s.bound > 0 && s.votesAllowed > 0 &&
        columns.all pair && proofs.length == s.columns && proofs.all (branches s.bound) &&
        limitOK s limit && textOK s text then .ok ()
    else .error "ballot.shape"
  | _ => .error "encoding.shape"

/-- Once the columns themselves bound the total, any other positive limit
    covering those columns gives the same structural ballot-part verdict. -/
theorem inspect_wide_limit (s : ContestShape) (next : Nat) (v : Value)
    (oldPos : 0 < s.votesAllowed) (newPos : 0 < next)
    (oldWide : s.columns * s.bound ≤ s.votesAllowed) (newWide : s.columns * s.bound ≤ next) :
    inspect {s with votesAllowed := next} v = inspect s v := by
  have lim (slot : Value) : limitOK {s with votesAllowed := next} slot = limitOK s slot := by
    unfold limitOK
    split <;> simp_all [Nat.not_lt.mpr oldWide, Nat.not_lt.mpr newWide]
  unfold inspect
  split <;> simp_all [textOK]

theorem inspect_ok {s : ContestShape} {v : Value} (ok : inspect s v = .ok ()) :
    ∃ columns proofs limit text,
      v = .array [.text s.id.val, .array columns, .array proofs, limit, text] ∧
      columns.length = s.columns ∧ proofs.length = s.columns := by
  unfold inspect at ok
  split at ok
  · rename_i name columns proofs limit text
    split at ok
    · cases ok
    rename_i hn
    split at ok
    · cases ok
    rename_i hc
    split at ok
    · rename_i h
      simp only [Bool.and_eq_true, beq_iff_eq] at h
      exact ⟨columns, proofs, limit, text, by simp_all, by simpa using hc,
        h.1.1.1.2⟩
    · cases ok
  · cases ok

/-- A valid part has six outer nodes, one pair per column or text
    ciphertext, one array per selection proof and one pair per response.
    Allow a small margin so ordinary shape errors retain their specific
    diagnostics. Treat the style as trusted, never take it from this part. -/
def nodeBudget (s : ContestShape) : Nat :=
  let proof := fun n => 1 + 3 * (n + 1)
  6 + s.columns * (3 + proof s.bound) +
    (if !s.ranked && s.votesAllowed < s.columns * s.bound then proof s.votesAllowed else 0) +
    (if s.textCiphertexts == 0 then 0 else 1 + 3 * s.textCiphertexts) + 32

private theorem all_bounds {p : Value → Bool} {d cost : Nat} {xs : List Value}
    (each : ∀ {v}, p v = true → v.depth ≤ d ∧ nodes v = cost)
    (ok : xs.all p = true) :
    depths xs ≤ d ∧ nodesAll xs = xs.length * cost := by
  induction xs with
  | nil => simp [depths, nodesAll]
  | cons v vs ih =>
    simp only [List.all_cons, Bool.and_eq_true] at ok
    obtain ⟨head, tail⟩ := ok
    obtain ⟨hd, hn⟩ := each head
    obtain ⟨td, tn⟩ := ih tail
    simp only [depths, nodesAll, List.length_cons, Nat.succ_mul, hn, tn]
    exact ⟨Nat.max_le.mpr ⟨hd, td⟩, Nat.add_comm _ _⟩

private theorem pair_bounds {v : Value} (ok : pair v = true) : v.depth ≤ 1 ∧ nodes v = 3 := by
  unfold pair at ok
  split at ok
  · simp [Value.depth, depths, nodes, nodesAll]
  · cases ok

private theorem branches_bounds {n : Nat} {v : Value} (ok : branches n v = true) :
    v.depth ≤ 2 ∧ nodes v = 1 + 3 * (n + 1) := by
  unfold branches at ok
  split at ok
  · rename_i xs
    simp only [Bool.and_eq_true, beq_iff_eq] at ok
    obtain ⟨d, c⟩ := all_bounds pair_bounds ok.2
    simp only [Value.depth, nodes, c, ok.1, Nat.mul_comm (n + 1)]
    exact ⟨Nat.succ_le_succ d, trivial⟩
  · cases ok

private theorem limit_bounds {s : ContestShape} {v : Value} (ok : limitOK s v = true) :
    v.depth ≤ 3 ∧ nodes v ≤ 1 +
      (if !s.ranked && s.votesAllowed < s.columns * s.bound then 1 + 3 * (s.votesAllowed + 1)
       else 0) := by
  unfold limitOK at ok
  split at ok
  · simp [Value.depth, depths, nodes, nodesAll]
  · simp only [Bool.and_eq_true] at ok
    obtain ⟨d, c⟩ := branches_bounds ok.2
    simp only [Value.depth, depths, nodes, nodesAll, c, ok.1.1, ok.1.2, Bool.and_self, ite_true]
    omega
  · cases ok

private theorem text_bounds {s : ContestShape} {v : Value} (ok : textOK s v = true) :
    v.depth ≤ 3 ∧ nodes v ≤ 1 +
      (if s.textCiphertexts == 0 then 0 else 1 + 3 * s.textCiphertexts) := by
  unfold textOK at ok
  split at ok
  · simp [Value.depth, depths, nodes, nodesAll]
  · simp only [Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq] at ok
    obtain ⟨d, c⟩ := all_bounds pair_bounds ok.2
    simp only [Value.depth, depths, nodes, nodesAll, c, ok.1.2, beq_iff_eq,
      ite_eq_right (Nat.ne_of_gt ok.1.1), Nat.mul_comm s.textCiphertexts]
    omega
  · cases ok

/-- The optional aggregate proof fixes its own branch count. Two shapes
    inspecting the same required proof must use the same votesAllowed. -/
theorem inspect_limit {s : ContestShape} {name : String} {cols proofs limits : List Value} {text : Value}
    (ok : inspect s (.array [.text name, .array cols, .array proofs, .array limits, text]) = .ok ()) :
    (limits = [] ∧ (s.ranked = true ∨ s.columns * s.bound ≤ s.votesAllowed)) ∨
    ∃ rs, limits = [.array rs] ∧ rs.length = s.votesAllowed + 1 := by
  simp only [inspect] at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  split at ok
  next h =>
    have layout := (Bool.and_eq_true_iff.mp (Bool.and_eq_true_iff.mp h).1).2
    cases limits with
    | nil => exact .inl ⟨rfl, by simpa [limitOK] using layout⟩
    | cons v tail =>
      cases tail with
      | cons => contradiction
      | nil =>
        cases v with
        | array rs =>
          have width := (Bool.and_eq_true_iff.mp (Bool.and_eq_true_iff.mp layout).2).1
          exact .inr ⟨rs, rfl, eq_of_beq width⟩
        | _ => simp [limitOK, branches] at layout
  · cases ok

/-- A structurally valid part fits the decoder's depth and allocation
    limits, including the optional limit proof and text ciphertexts. -/
theorem inspect_bounds {s : ContestShape} {v : Value} (ok : inspect s v = .ok ()) :
    v.depth ≤ 16 ∧ nodes v ≤ nodeBudget s := by
  unfold inspect at ok
  split at ok
  · rename_i name columns proofs limit text
    split at ok
    · cases ok
    split at ok
    · cases ok
    rename_i hc
    split at ok
    · rename_i h
      simp only [Bool.and_eq_true, beq_iff_eq] at h
      have len : columns.length = s.columns := by simpa using hc
      obtain ⟨cd, cn⟩ := all_bounds pair_bounds h.1.1.1.1.2
      obtain ⟨pd, pn⟩ := all_bounds branches_bounds h.1.1.2
      obtain ⟨ld, ln⟩ := limit_bounds h.1.2
      obtain ⟨td, tn⟩ := text_bounds h.2
      simp only [Value.depth, depths, nodes, nodesAll, nodeBudget, cn, pn, len, h.1.1.1.2,
        Nat.mul_add s.columns 3]
      omega
    · cases ok
  · cases ok

/-- Verify one fetched body before releasing its value for proof checking. -/
def bind (s : ContestShape) (expected : Digest) (raw : ByteArray) : Except String Value :=
  if raw.size > maxBytes then .error "row.oversize"
  else if sha raw ≠ expected.val then .error "ballot.part"
  else if !withinNodes raw (nodeBudget s) 1 0 then .error "limits.exceeded"
  else match Cbor.decode ⟨16, maxBytes⟩ raw with
    | .error e => .error e.code
    | .ok part =>
      match inspect s part with
      | .error e => .error e
      | .ok () => .ok part

/-- For a structurally correct part that fits the wire limit, binding its
    canonical bytes succeeds precisely at the digest of those bytes. -/
theorem bind_encode {s : ContestShape} {v : Value}
    (ok : inspect s v = .ok ()) (size : (encode v).size ≤ maxBytes) (expected : Digest) :
    bind s expected (encode v) =
      if sha (encode v) = expected.val then .ok v else .error "ballot.part" := by
  obtain ⟨depth, count⟩ := inspect_bounds ok
  have small : maxBytes < 2^64 := by decide
  have guard := withinNodes_encode (Nat.lt_of_le_of_lt size small) count
  have decoded := decode_encode (limits := ⟨16, maxBytes⟩) small depth size
  by_cases same : sha (encode v) = expected.val <;>
    simp [bind, Nat.not_lt_of_ge size, same, guard, decoded, ok]

theorem bind_ok {s : ContestShape} {expected : Digest} {raw : ByteArray} {part : Value}
    (ok : bind s expected raw = .ok part) :
    raw.size ≤ maxBytes ∧ sha raw = expected.val ∧ raw = Cbor.encode part ∧
    inspect s part = .ok () := by
  unfold bind at ok
  split at ok
  · cases ok
  rename_i size
  split at ok
  · cases ok
  rename_i digest
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i value decoded
  split at ok
  · cases ok
  rename_i checked
  cases ok
  exact ⟨Nat.le_of_not_gt size, by simpa using digest, Cbor.encode_of_decode decoded, checked⟩

/-- Supply bodies in the order of the checked header. The caller can use
    `bind` on individual blobs when streaming instead of collecting them. -/
def check (style : BallotStyle) (header : BallotHeader) (bodies : List ByteArray) :
    Except String Unit := do
  checkStyle style header
  if bodies.length < style.contests.length then throw "row.missing"
  if bodies.length > style.contests.length then throw "ballot.part"
  for s in style.contests, ref in header.parts.val, body in bodies do
    let _ ← bind s ref.2 body

end BallotPart
end SafeVote.Format2
