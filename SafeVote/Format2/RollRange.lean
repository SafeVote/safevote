import SafeVote.Format2.RollEvidence
import SafeVote.Format2.Close
import SafeVote.Profile.Checked

/-! A partial RFC 6962 tree for one range of the locked roll (§5.1).
    Its shape and split positions come solely from the pinned head. -/
namespace SafeVote.Format2.Roll.UnitRange
open Cbor Profile

private def digestRoot (xs : List Bytes) : Digest :=
  ⟨Log.mth xs, Log.root_size (by simp [Log.leafHash, Log.sha_size])⟩

/-- At each disclosed position an alternative body under the same tree root
    would exhibit two distinct SHA-256 inputs with equal outputs. -/
def Binds (n start : Nat) (rows : List Bytes) (root : Bytes) : Prop :=
  ∀ (xs : List Bytes), xs.length = n → Log.mth xs = root →
    ∀ i < rows.length, xs[start + i]? = rows[i]? ∨ ∃ x y, Log.Collide x y

private theorem whole (rows : List Bytes) : Binds rows.length 0 rows (Log.mth rows) := by
  intro xs len root i _
  rcases Log.mth_injective len root with rfl | ⟨x, _, y, _, hc⟩
  · simp
  · exact .inr ⟨x, y, hc⟩

private theorem join {n k start : Nat} {rows : List Bytes} {l r : Digest}
    (many : 2 ≤ n) (split : k = Log.split n)
    (left : Binds k (min start k) (rows.take (k - start)) l.val)
    (right : Binds (n - k) (start - k) (rows.drop (k - start)) r.val) :
    Binds n start rows (Log.nodeHash l.val r.val) := by
  intro xs len root i inside
  have small := Log.split_lt many
  have eqroot : Log.mth xs = Log.nodeHash (Log.mth (xs.take k)) (Log.mth (xs.drop k)) := by
    unfold Log.mth
    rw [Log.root_node (by simp [len, many]), List.length_map, len, ← split]
    simp
  have width : (Log.mth (xs.take k)).size = l.val.size := (digestRoot _).property.trans l.property.symm
  rcases Log.nodeHash_inj_left width (eqroot.symm.trans root) with ⟨hl, hr⟩ | collision
  · by_cases side : start + i < k
    · have hi : i < (rows.take (k - start)).length := by simp only [List.length_take]; omega
      have h := left (xs.take k) (by rw [List.length_take, len]; omega) hl i hi
      rw [Nat.min_eq_left (by omega), List.getElem?_take, ite_eq_left side,
        List.getElem?_take, ite_eq_left (by omega)] at h
      exact h
    · have hi : i - (k - start) < (rows.drop (k - start)).length := by simp only [List.length_drop]; omega
      have h := right (xs.drop k) (by simp [len]) hr _ hi
      rw [List.getElem?_drop, List.getElem?_drop,
        show k + (start - k + (i - (k - start))) = start + i by omega,
        show k - start + (i - (k - start)) = i by omega] at h
      exact h
  · exact .inr ⟨_, _, collision⟩

private structure Partial (n start : Nat) (rows : List Bytes) where
  hash : Digest
  rest : List Digest
  binds : Binds n start rows hash.val

/-- A maximal outside subtree consumes one hash; a fully disclosed subtree
    hashes the supplied bodies. Only the two boundaries need further splits. -/
private def walk (n start : Nat) (rows : List Bytes) (borders : List Digest)
    (fits : start + rows.length ≤ n) : Option (Partial n start rows) := do
  if empty : rows = [] then
    let h :: rest := borders | none
    return ⟨h, rest, by simp [Binds, empty]⟩
  else if full : rows.length = n then
    return ⟨digestRoot rows, borders, by
      have hz : start = 0 := by omega
      simpa only [← full, hz, digestRoot] using whole rows⟩
  else
    have many : 2 ≤ n := by
      have : 0 < rows.length := List.length_pos_iff.mpr empty
      omega
    let k := Log.split n
    have small : k < n := Log.split_lt many
    have pos : 0 < k := Log.split_pos n
    let left ← walk k (min start k) (rows.take (k - start)) borders (by
      simp only [List.length_take]; omega)
    let right ← walk (n - k) (start - k) (rows.drop (k - start)) left.rest (by
      simp only [List.length_drop]; omega)
    return ⟨⟨Log.nodeHash left.hash.val right.hash.val, Log.nodeHash_size ..⟩, right.rest,
      join many rfl left.binds right.binds⟩
termination_by n

/-- Local transport bound. Each valid leaf contains at least three digests.
    A UInt64-sized tree has height at most 64 with two boundary paths. -/
private def maxLeaves := headLimit / 96
abbrev Evidence :=
  { xs : List { b : Bytes // b.size ≤ headerLimit } // 0 ≤ xs.length ∧ xs.length ≤ headLimit / 96 } ×
  { hs : List Digest // 0 ≤ hs.length ∧ hs.length ≤ 128 }

def codec : Codec Evidence :=
  (Codec.record (.field (.list (.bytesUpTo headerLimit) 0 maxLeaves)
    (.field (.list (.bytes 32) 0 128) .nil))).iso
    (fun v => (v.1, v.2.1)) (fun v => (v.1, v.2, ()))

private theorem leafBytes {rows : List Bytes} {leaves : List Leaf}
    (read : rows.mapM readLeaf = .ok leaves) : leaves.map Leaf.encode = rows := by
  induction rows generalizing leaves with
  | nil => simp at read; cases read; rfl
  | cons r rs ih =>
    rw [List.mapM_cons, Profile.Checked.bind_ok] at read
    obtain ⟨l, decoded, read⟩ := read
    rw [Profile.Checked.bind_ok] at read
    obtain ⟨ls, tail, read⟩ := read
    cases (Profile.Checked.pure_ok.mp read)
    simp [ih tail, readLeaf_ok decoded]

/-- Reconstruct the RFC root from exactly the supplied material. A zero-size
    roll has no legal head. An empty range in a nonempty roll consumes its
    sole outside subtree, the whole-tree digest. -/
def reconstruct (n start : Nat) (rows : List Bytes) (borders : List Digest) :
    Option { root : Digest // Binds n start rows root.val } := do
  guard (0 < n && n < 2^64)
  if fits : start + rows.length ≤ n then
    let result ← walk n start rows borders fits
    guard result.rest.isEmpty
    return ⟨result.hash, result.binds⟩
  else none

private def needSome {α : Type} (result : Option α) (code : String) :
    Check { value : α // result = some value } :=
  match result with
  | some value => .ok ⟨value, rfl⟩
  | none => .error code

structure Checked (units : List Token) (pin : Digest) (raw : Bytes) (unitId : Token)
    (packet : Bytes) where
  head : Head
  range : Range
  evidence : Evidence
  leaves : List Leaf
  pinned : readHead units pin raw = .ok head
  selected : head.ranges.find? (fun r => r.unitId == unitId) = some range
  canonical : packet = codec.encode evidence
  bodies : leaves.map Leaf.encode = evidence.1.val.map Subtype.val
  count : (evidence.1.val.map Subtype.val).length = range.count.toNat
  named : ∀ leaf ∈ leaves, leaf.unitId = unitId
  ordered : (leaves.map (fun l => num l.handle.val)).Pairwise (· < ·)
  reconstructed :
    (reconstruct head.size.toNat range.start.toNat (evidence.1.val.map Subtype.val) evidence.2.val).map
      Subtype.val = some head.root
  boundRoot : Binds head.size.toNat range.start.toNat (evidence.1.val.map Subtype.val) head.root.val

private def witness {α : Type} (result : Check α) : Check { value : α // result = .ok value } :=
  match result with
  | .ok value => .ok ⟨value, rfl⟩
  | .error code => .error code

/-- The caller supplies the ordered units and an authenticated head-body digest.
    No count, start, tree shape or left/right flags come from the proof. -/
def verify (units : List Token) (pin : Digest) (raw : Bytes) (unitId : Token) (packet : Bytes) :
    Check (Checked units pin raw unitId packet) := do
  let ⟨head, pinned⟩ ← witness (readHead units pin raw)
  let ⟨range, selected⟩ ← needSome (head.ranges.find? (fun r => r.unitId == unitId)) "roll.range"
  require (packet.size ≤ headLimit && range.count.toNat ≤ maxLeaves) "limits.exceeded"
  require (withinNodes packet (3 + range.count.toNat + 128) 1 0) "limits.exceeded"
  let parsing := codec.decode ⟨2, headLimit⟩ packet
  let ⟨ev, decoded⟩ ← (show Check { e // parsing = .ok e } from
    match parsing with
    | .ok ev => .ok ⟨ev, rfl⟩
    | .error e => .error (match e with
      | .wrongType | .wrongLength | .outOfRange => "encoding.shape"
      | other => other.code))
  let rows := ev.1.val.map Subtype.val
  if count : rows.length = range.count.toNat then
    let ⟨leaves, read⟩ ← witness (rows.mapM readLeaf)
    if named : leaves.all (fun l => l.unitId == unitId) then
      if ordered : Close.increasing (leaves.map (fun l => num l.handle.val)) then
        let ⟨result, built⟩ ← needSome (reconstruct head.size.toNat range.start.toNat rows ev.2.val) "roll.root"
        if matched : result.val = head.root then
          return ⟨head, range, ev, leaves, pinned, selected, codec.encode_of_decode decoded,
            leafBytes read, count, by simpa only [List.all_eq_true, beq_iff_eq] using named,
            Close.increasing_ok ordered, by rw [built]; exact congrArg some matched, matched ▸ result.property⟩
        else throw "roll.root"
      else throw "roll.order"
    else throw "roll.range"
  else throw "roll.range"

/-- Against a completed audit of the same head, every disclosed canonical
    body is at its exact global position, or there is a SHA-256 collision. -/
theorem Checked.at_index (v : Checked units pin raw unitId packet) {xs : List Bytes}
    (a : Audited units pin raw xs) (i : Nat) (inside : i < v.leaves.length) :
    xs[v.range.start.toNat + i]? = (v.leaves.map Leaf.encode)[i]? ∨ ∃ x y, Log.Collide x y := by
  have same : a.head = v.head := Except.ok.inj (a.pinned.symm.trans v.pinned)
  rw [v.bodies]
  exact v.boundRoot xs (same ▸ a.count) (same ▸ a.root) i (by simpa [← v.bodies] using inside)

end SafeVote.Format2.Roll.UnitRange
