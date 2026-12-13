import SafeVote.Format2.CurveContext
import SafeVote.Profile.Suite.Threshold

/-! P-384 key derivation for §9.2. The caller authenticates the coefficient
rows in guardian order. Each row starts with its constant commitment. -/
namespace SafeVote.Format2.CurveKeys
open Profile
open Sig.Ecdsa (Point)

abbrev Matrix := List (List Bytes)
abbrev Points := List (List Point)

def jointPoint (points : Points) : Point :=
  points.foldl (fun acc row => P384.suite.mul acc (row.headD P384.suite.one)) P384.suite.one

/-- The product of the guardian polynomials evaluated at one public index,
in the exact order of the signed rows. -/
def sharePoint (points : Points) (index : Nat) : Point :=
  points.foldl (fun acc row => P384.suite.mul acc (P384.suite.shareKey row index)) P384.suite.one

def evaluations (points : Points) (n : Nat) : List Bytes :=
  (List.range' 1 n).map fun index => P384.suite.encode (sharePoint points index)

structure Derived (n k maxCells : UInt64) (matrix : Matrix) where
  joint : Bytes
  shares : List Bytes
  threshold : 2 ≤ k ∧ k ≤ n
  budget : n.toNat * k.toNat ≤ maxCells.toNat
  height : matrix.length = n.toNat
  width : ∀ row ∈ matrix, row.length = k.toNat
  points : Points
  decoded : matrix.mapM (List.mapM P384.decode) = some points
  jointKey : joint = P384.suite.encode (jointPoint points)
  shareKeys : shares = evaluations points n.toNat
  checked : CurveContext.checkKeys n.toNat joint shares = .ok ()

private def exactly (n : Nat) (xs : List α) : Bool := (xs.take (n+1)).length == n

private theorem exactly_ok {n : Nat} {xs : List α} : exactly n xs = true ↔ xs.length = n := by
  simp only [exactly, beq_iff_eq, List.length_take]
  omega

/-- Bound the row and cell traversals before decoding points or allocating
shares. With n-by-k commitments the literal §9.2 product visits n·k cells
per share. The caller also bounds the n(n+1) signed ceremony rows. -/
def derive (n k maxCells : UInt64) (matrix : Matrix) : Check (Derived n k maxCells matrix) := do
  if threshold : 2 ≤ k ∧ k ≤ n then
    if budget : n.toNat * k.toNat ≤ maxCells.toNat then
      if height : exactly n.toNat matrix then
        if width : matrix.all (exactly k.toNat) then
          match decoded : matrix.mapM (List.mapM P384.decode) with
          | none => throw "suite.element"
          | some points =>
            let joint := P384.suite.encode (jointPoint points)
            let shares := evaluations points n.toNat
            match valid : CurveContext.checkKeys n.toNat joint shares with
            | .error why => throw why
            | .ok () => return ⟨joint,shares,threshold,budget,exactly_ok.mp height,
                by simpa only [List.all_eq_true,exactly_ok] using width,points,decoded,rfl,rfl,valid⟩
        else throw "ceremony.incomplete"
      else throw "ceremony.incomplete"
    else throw "limits.exceeded"
  else throw "definition.invalid"

private theorem map_roundtrip {α β : Type} {read : α → Option β} {write : β → α}
    (roundtrip : ∀ x y, read x = some y → write y = x)
    {xs : List α} {ys : List β} (ok : xs.mapM read = some ys) : ys.map write = xs := by
  induction xs generalizing ys with
  | nil =>
    change some [] = some ys at ok
    cases ok
    rfl
  | cons x rest ih =>
    rw [List.mapM_cons] at ok
    cases hx : read x with
    | none => simp [hx] at ok
    | some b =>
      cases ht : rest.mapM read with
      | none => simp [hx,ht] at ok
      | some bs =>
        simp [hx,ht] at ok
        subst ys
        simp [roundtrip x b hx, ih ht]

/-- Re-encoding the evaluated points recovers the whole original signed
matrix, including each coefficient's position within its guardian's row. -/
theorem Derived.canonical_matrix {n k maxCells matrix} (d : Derived n k maxCells matrix) :
    d.points.map (List.map P384.suite.encode) = matrix :=
  map_roundtrip (fun _ _ h => map_roundtrip (fun _ _ read => (P384.decode_ok read).1) h) d.decoded

/-- The share in zero-based output slot j uses guardian index j+1. -/
theorem Derived.share_at {n k maxCells matrix} (d : Derived n k maxCells matrix)
    (j : Nat) (inside : j < n.toNat) :
    d.shares[j]? = some (P384.suite.encode (sharePoint d.points (j+1))) := by
  rw [d.shareKeys]
  simp [evaluations,inside,Nat.add_comm]

end SafeVote.Format2.CurveKeys
