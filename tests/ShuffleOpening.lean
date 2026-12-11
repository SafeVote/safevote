import SafeVote.Format2.ShuffleOpening

namespace SafeVote.Format2.ShuffleOpening
open Profile

-- Two rows swap as units. Both independent column masks of each row are retained.
example {k : Nat} {a b c d aa bb cc dd : Cell}
    (h₁ : Reencrypts k a aa) (h₂ : Reencrypts k b bb)
    (h₃ : Reencrypts k c cc) (h₄ : Reencrypts k d dd) :
    Stage k [[a,b], [c,d]] [[cc,dd], [aa,bb]] :=
  ⟨[[c,d],[a,b]], .swap _ _ _,
   .cons (.cons h₃ (.cons h₄ .nil)) (.cons (.cons h₁ (.cons h₂ .nil)) .nil)⟩

-- With no mix stages, the initial ciphertext matrix is itself opened.
example {keys : ElectionContext.Keys} {t : Nat} {rows : Rows} {a b : List (List Nat)}
    (ceremony : CeremonyKeys.ShareKeys keys t)
    (input : EncryptedRows keys.joint rows a) (opened : Aligned (Aligned (Opens keys t)) rows b) :
    b.Perm a := opened_rows_perm ceremony input (.nil _) opened

-- Keeping each column multiset separately permits this mix, but the row conclusion rules it out.
example {keys : ElectionContext.Keys} {threshold : Nat} {initial last : Rows} {stages : List Rows}
    (ceremony : CeremonyKeys.ShareKeys keys threshold)
    (counted : EncryptedRows keys.joint initial [[0,0],[1,1]])
    (shuffled : Stages keys.joint initial stages last) :
    ¬ Aligned (Aligned (Opens keys threshold)) last [[0,1],[1,0]] := by
  intro opened
  have impossible : ¬ [[0,1],[1,0]].Perm ([[0,0],[1,1]] : List (List Nat)) := by decide
  exact impossible (opened_rows_perm ceremony counted shuffled opened)

-- Exact arity precludes omitting a row's last column.
example {k : Nat} {a b c : Cell} : ¬ Aligned (Reencrypts k) [a,b] [c] := by
  intro aligned
  cases aligned with
  | cons _ tail => cases tail

end SafeVote.Format2.ShuffleOpening
