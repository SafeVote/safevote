import SafeVote.Sig.DerNumber
import SafeVote.Sig.DerDecode

/-! Canonical encoding and exact failure conditions for the ECDSA DER parser. -/
namespace SafeVote.Sig.Ecdsa.Der

theorem Length.unique {x y : Bytes} {n m : Nat}
    (left : Length n x) (right : Length m y) (eq : n = m) : x = y := by
  cases left with
  | short n lt =>
    cases right with
    | short m _ => rw [eq]
    | long => omega
  | long a pa _ ha _ =>
    cases right with
    | short => omega
    | long b pb _ hb _ => rw [unsigned_unique pa pb ha hb eq]

theorem Value.unique {tag : UInt8} {contents x y : Bytes}
    (left : Value tag contents x) (right : Value tag contents y) : x = y := by
  obtain ⟨_, a, rfl⟩ := left
  obtain ⟨_, b, rfl⟩ := right
  rw [a.unique b rfl]

theorem Integer.unique {n : Nat} {x y : Bytes}
    (left : Integer n x) (right : Integer n y) : x = y := by
  obtain ⟨_, ma, ea, a⟩ := left
  obtain ⟨_, mb, eb, b⟩ := right
  cases integer_unique ma mb (ea.trans eb.symm)
  exact a.unique b

theorem Signature.unique {r s : Nat} {x y : Bytes}
    (left : Signature r s x) (right : Signature r s y) : x = y := by
  obtain ⟨_, _, ar, asig, a⟩ := left
  obtain ⟨_, _, br, bsig, b⟩ := right
  cases ar.unique br
  cases asig.unique bsig
  exact a.unique b

/-- No two accepted encodings of the same scalar pair differ, even if
    the pair is subsequently refused by the curve's range checks. -/
theorem decode_unique {x y : Bytes} {r s : Nat}
    (left : decodeDer x = some (r, s)) (right : decodeDer y = some (r, s)) : x = y :=
  (decode_iff.mp left).unique (decode_iff.mp right)

theorem refuse_iff {raw : Bytes} : decodeDer raw = none ↔ ¬ ∃ r s, Signature r s raw := by
  simp only [← decode_iff]
  cases decodeDer raw with
  | none => simp
  | some p => cases p; simp

end SafeVote.Sig.Ecdsa.Der
