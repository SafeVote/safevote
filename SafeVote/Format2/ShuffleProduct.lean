import SafeVote.Profile.Group

/-! The Terelius–Wikström link equations and the end equation give two
openings of the last chain point. Their second exponents are the products of
the extracted weights and of the public batch scalars respectively. This
argument starts with extracted equations; it makes no claim about extracting
them from a single Fiat–Shamir transcript. -/
namespace SafeVote.Format2.ShuffleProduct
open Profile

structure Link where
  point : Nat
  mask : Nat
  weight : Nat

/-- The first link takes the caller's starting point; each later one takes
the preceding link's point. The endpoint of an empty suffix is its start. -/
def Chain (previous : Nat) : List Link → Nat → Prop
  | [], last => last = previous
  | link :: rest, last =>
    link.point = mul (power g link.mask) (power previous link.weight) ∧
    Chain link.point rest last

def opening (h₀ mask exponent : Nat) : Nat :=
  mul (power g mask) (power h₀ exponent)

/-- At each link the previous mask is multiplied by the new weight before
the link's own mask is added. -/
def combinedMask (links : List Link) (initial : Nat := 0) : Nat :=
  links.foldl (fun m link => link.mask + m * link.weight) initial

private theorem step (h₀ m e r v : Nat) :
    mul (power g r) (power (opening h₀ m e) v) = opening h₀ (r + m * v) (e * v) := by
  rw [opening, mul_power, power_power, power_power, ← mul_assoc, power_add, opening]

private theorem chain_from {h₀ previous last : Nat} (links : List Link) {m e : Nat}
    (start : previous = opening h₀ m e) (linksHold : Chain previous links last) :
    last = opening h₀ (combinedMask links m) (e * (links.map Link.weight).prod) := by
  induction links generalizing m e previous with
  | nil => simpa [Chain, combinedMask] using linksHold.trans start
  | cons link rest ih =>
    obtain ⟨first, tail⟩ := linksHold
    rw [start, step] at first
    simpa only [combinedMask, List.foldl_cons, List.map_cons, List.prod_cons, Nat.mul_assoc] using
      ih first tail

/-- The final point opens with the derived mask and the product of every
extracted link weight, including repeated or zero weights. -/
theorem chain_opening {h₀ last : Nat} {links : List Link} (residue : h₀ < p)
    (linksHold : Chain h₀ links last) :
    last = opening h₀ (combinedMask links) (links.map Link.weight).prod := by
  have start : h₀ = opening h₀ 0 1 := by rw [opening, power_zero, power_one residue, one_mul residue]
  simpa only [Nat.one_mul] using chain_from links start linksHold

/-- A single point with two explicit openings to different canonical
second exponents. All four supplied scalars are in the field's wire range. -/
structure Collision (h₀ point m e m' e' : Nat) : Prop where
  left : point = opening h₀ m e
  right : point = opening h₀ m' e'
  canonical : m < q ∧ e < q ∧ m' < q ∧ e' < q
  different : e ≠ e'

private theorem reduce_opening {h₀ : Nat} (order : power h₀ q = 1) (m e : Nat) :
    opening h₀ m e = opening h₀ (m % q) (e % q) := by
  exact (congrArg (fun z => mul z (power h₀ e)) (power_order g_order m)).trans
    (congrArg (mul (power g (m % q))) (power_order order e))

private theorem batch_acc (xs : List Nat) (a : Nat) :
    xs.foldl (fun acc u => (acc * u) % q) (a % q) = (a * xs.prod) % q := by
  induction xs generalizing a with
  | nil => simp
  | cons x rest ih =>
    simp only [List.foldl_cons, List.prod_cons, Nat.mod_mul_mod]
    rw [ih, Nat.mul_assoc]

/-- The modular accumulation in the verifier computes the product used in
the end representation. -/
theorem batch_product (xs : List Nat) :
    xs.foldl (fun acc u => (acc * u) % q) 1 = xs.prod % q := by
  simpa only [Nat.mod_eq_of_lt one_lt_q, Nat.one_mul] using batch_acc xs 1

/-- Turn the representation of the verifier's end statement, extracted
relative to g, into an opening of the last point. This includes total zero. -/
theorem opening_of_end_statement {h₀ last ρ total : Nat} (order : power h₀ q = 1)
    (lastResidue : last < p) (canonical : total < q)
    (repr : mul last (power h₀ ((q - total) % q)) = power g ρ) :
    last = opening h₀ ρ total := by
  have inverse : mul (power h₀ ((q - total) % q)) (power h₀ total) = 1 := by
    rw [← power_order order (q - total), power_add, Nat.sub_add_cancel (Nat.le_of_lt canonical), order]
  rw [opening, ← repr, mul_assoc, inverse, mul_one lastResidue]

/-- Unequal products construct a binding collision from the supplied link
and end representations. No global uniqueness of Pedersen openings is assumed. -/
theorem product_or_collision {h₀ last ρ : Nat} {links : List Link} {batch : List Nat}
    (member : Profile.member h₀ = true) (linksHold : Chain h₀ links last)
    (endOpening : last = opening h₀ ρ (batch.prod % q)) :
    (links.map Link.weight).prod % q = batch.prod % q ∨
    Collision h₀ last (combinedMask links % q) ((links.map Link.weight).prod % q)
      (ρ % q) (batch.prod % q) := by
  obtain ⟨_, residue, order⟩ := member_iff.mp member
  by_cases equal : (links.map Link.weight).prod % q = batch.prod % q
  · exact Or.inl equal
  · refine Or.inr ⟨(chain_opening residue linksHold).trans (reduce_opening order _ _), ?_,
        ⟨Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos, Nat.mod_lt _ q_pos⟩, equal⟩
    simpa only [Nat.mod_mod] using endOpening.trans (reduce_opening order _ _)

/-- On an extraction where these two openings do not give a binding
collision, the two products agree in the scalar field. -/
theorem product_of_binding {h₀ last ρ : Nat} {links : List Link} {batch : List Nat}
    (member : Profile.member h₀ = true) (linksHold : Chain h₀ links last)
    (endOpening : last = opening h₀ ρ (batch.prod % q))
    (binding : ¬ Collision h₀ last (combinedMask links % q) ((links.map Link.weight).prod % q)
      (ρ % q) (batch.prod % q)) :
    (links.map Link.weight).prod % q = batch.prod % q :=
  (product_or_collision member linksHold endOpening).resolve_right binding

end SafeVote.Format2.ShuffleProduct
