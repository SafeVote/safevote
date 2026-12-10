import SafeVote.Profile.Suite.Proofs

/-! # A quorum of guardians over a suite

The election key is shared by a polynomial. Its coefficients are committed to
in public, the constant one being the election key, and guardian `i` holds the
value at `i`. `shareKey` computes the public key of that share from the
commitments. To open a ciphertext each guardian of a quorum publishes a
factor, and a verifier raises the factors to the Lagrange weights of the
quorum and multiplies them.

This file defines that check for any number of guardians and proves what it
gives. Take a quorum of different indices below `q` that has at least as many
guardians as the polynomial has coefficients.

* The public share keys of the quorum, raised to the weights, multiply to the
  election key (`shareKeys_recombine`). The commitments need only be members.
  None has to be a power of `g`.
* The column equation for a lifted encryption and honest factors holds only
  for the encrypted number (`honest_column`).
* If every counted ciphertext encrypts zero or one and every factor is
  honest, an accepted total is the number of ciphertexts that encrypt one
  (`sound_total` for one column, `columns_sound` for a column of the whole
  check).

The weights are `lagrange` of `Profile/Interpolation.lean`, and the identity
they satisfy is proven there once. Nothing here says that a factor is honest.
That is the statement of a share proof. -/

namespace SafeVote.Profile.Suite
variable {G : Type}

/-! ## Share keys -/

/-- The product of `cs[t] ^ (i ^ (m + t))` over the positions `t` of `cs`. -/
def shareKeyFrom (S : Suite G) (i : Nat) : Nat → List G → G
  | _, [] => S.one
  | m, c :: cs => S.mul (S.power c (i ^ m)) (S.shareKeyFrom i (m + 1) cs)

/-- The public share key of guardian `i`. `coeffs` are the commitments to the
    coefficients of the polynomial that shares the election key, lowest first,
    so the first of them is the election key. The share key is the product of
    `coeffs[m] ^ (i ^ m)`, the commitment to the value of the polynomial at
    `i`. -/
def shareKey (S : Suite G) (coeffs : List G) (i : Nat) : G := S.shareKeyFrom i 0 coeffs

/-- The statement of a share proof: the factor `d` is the ciphertext's first
    component raised to the exponent of guardian `i`'s public share key. -/
def HonestShare (S : Suite G) (coeffs : List G) (i : Nat) (ct : Cipher G) (d : G) : Prop :=
  S.SameLog S.g ct.a (S.shareKey coeffs i) d

/-! ## The column check -/

/-- The Lagrange weights of the guardians of a quorum, in its order. -/
def weights (S : Suite G) (quorum : List Nat) : List Nat := quorum.map (lagrange S.q quorum)

/-- The factors, each raised to its weight, multiplied. -/
def recombine (S : Suite G) : List Nat → List G → G
  | w :: ws, d :: ds => S.mul (S.power d w) (S.recombine ws ds)
  | _, _ => S.one

/-- The check of one tally column. The total is at most the turnout, there is
    one factor for every weight, and the recombined factors times `g` raised
    to the total are the second component of the ciphertext. -/
def columnOK [BEq G] (S : Suite G) (turnout : Nat) (weights : List Nat) (ct : Cipher G)
    (factors : List G) (n : Nat) : Bool :=
  n ≤ turnout && factors.length == weights.length &&
    S.mul (S.recombine weights factors) (S.power S.g n) == ct.b

/-- The column check for any number of share sets. `sets` holds one list of
    factors for every guardian of the quorum, in the order of `weights`, with
    one factor for every column. The ciphertexts, every share set and the
    totals must end together, so a short list cannot truncate a count. -/
def columnsOK [BEq G] (S : Suite G) (turnout : Nat) (weights : List Nat) :
    List (Cipher G) → List (List G) → List Nat → Bool
  | [], sets, [] => sets.all List.isEmpty
  | ct :: cts, sets, n :: ns =>
    sets.all (fun set => !set.isEmpty) &&
      S.columnOK turnout weights ct (sets.filterMap List.head?) n &&
      S.columnsOK turnout weights cts (sets.map List.tail) ns
  | _, _, _ => false

/-- `columnOK` accepts exactly a total within the turnout, one factor for
    every weight and the column equation. -/
theorem columnOK_iff [BEq G] [LawfulBEq G] {S : Suite G} {turnout : Nat} {ws : List Nat}
    {ct : Cipher G} {ds : List G} {n : Nat} :
    S.columnOK turnout ws ct ds n = true ↔
      n ≤ turnout ∧ ds.length = ws.length ∧
        S.mul (S.recombine ws ds) (S.power S.g n) = ct.b := by
  simp only [columnOK, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq, and_assoc]

private theorem heads_eq : ∀ {sets : List (List G)},
    sets.all (fun set => !set.isEmpty) = true →
      sets.map (fun set => set[0]?) = (sets.filterMap List.head?).map some
  | [], _ => rfl
  | [] :: _, h => by simp at h
  | (x :: xs) :: sets, h => by
    simp only [List.all_cons, Bool.and_eq_true] at h
    simp only [List.map_cons, List.filterMap_cons, List.head?_cons, List.getElem?_cons_zero,
      heads_eq h.2]

/-- One column of an accepted `columnsOK` check. The factors of column `k` are
    the entries at `k` of the share sets, in their order, and `columnOK`
    accepts them with the ciphertext and the total of that column. -/
theorem columnsOK_column [BEq G] {S : Suite G} {turnout : Nat} {ws : List Nat} :
    ∀ {cts : List (Cipher G)} {sets : List (List G)} {ns : List Nat},
      S.columnsOK turnout ws cts sets ns = true → ∀ {k : Nat} {ct : Cipher G} {n : Nat},
        cts[k]? = some ct → ns[k]? = some n →
          ∃ ds, sets.map (fun set => set[k]?) = ds.map some ∧
            S.columnOK turnout ws ct ds n = true
  | [], _, _, _, _, _, _, hct, _ => by simp at hct
  | _ :: _, _, [], h, _, _, _, _, _ => by simp [columnsOK] at h
  | c :: cs, sets, n' :: ns, h, 0, ct, n, hct, hn => by
    simp only [columnsOK, Bool.and_eq_true] at h
    simp only [List.getElem?_cons_zero, Option.some.injEq] at hct hn
    subst hct hn
    exact ⟨_, heads_eq h.1.1, h.1.2⟩
  | c :: cs, sets, n' :: ns, h, k + 1, ct, n, hct, hn => by
    simp only [columnsOK, Bool.and_eq_true] at h
    simp only [List.getElem?_cons_succ] at hct hn
    obtain ⟨ds, hds, hcol⟩ := columnsOK_column h.2 hct hn
    refine ⟨ds, ?_, hcol⟩
    rw [← hds, List.map_map]
    apply List.map_congr_left
    intro set _
    simp only [Function.comp_apply, List.getElem?_tail]

/-- The lists that pass `columnsOK` end together: there is a total for every
    ciphertext, and every share set has a factor for every ciphertext. -/
theorem columnsOK_length [BEq G] {S : Suite G} {turnout : Nat} {ws : List Nat} :
    ∀ {cts : List (Cipher G)} {sets : List (List G)} {ns : List Nat},
      S.columnsOK turnout ws cts sets ns = true →
        ns.length = cts.length ∧ ∀ set ∈ sets, set.length = cts.length
  | [], sets, [], h => by
    simp only [columnsOK, List.all_eq_true, List.isEmpty_iff] at h
    exact ⟨rfl, fun set hset => by rw [h set hset]; rfl⟩
  | [], _, _ :: _, h => by simp [columnsOK] at h
  | _ :: _, _, [], h => by simp [columnsOK] at h
  | c :: cs, sets, n :: ns, h => by
    simp only [columnsOK, Bool.and_eq_true, List.all_eq_true] at h
    obtain ⟨hns, hsets⟩ := columnsOK_length h.2
    refine ⟨by rw [List.length_cons, List.length_cons, hns], fun set hset => ?_⟩
    have htail := hsets set.tail (List.mem_map_of_mem hset)
    have hne := h.1.1 set hset
    cases set with
    | nil => simp at hne
    | cons x xs =>
      rw [List.length_cons, List.length_cons]
      exact congrArg (· + 1) htail

/-- Lists that agree position by position through `f` are each other's map. -/
private theorem eq_map_of_zip {α β : Type} {f : α → β} : ∀ {xs : List α} {ys : List β},
    ys.length = xs.length → (∀ p ∈ xs.zip ys, p.2 = f p.1) → ys = xs.map f
  | [], [], _, _ => rfl
  | [], _ :: _, h, _ => by simp at h
  | _ :: _, [], h, _ => by simp at h
  | x :: xs, y :: ys, h, hall => by
    have hy : y = f x := hall (x, y) (by simp)
    have ht : ys = xs.map f :=
      eq_map_of_zip (by simpa using h) fun p hp => hall p (by simp [hp])
    rw [List.map_cons, ← hy, ← ht]

namespace Laws
variable {S : Suite G}

/-! ## Membership -/

theorem member_shareKeyFrom (L : S.Laws) {cs : List G} (hcs : ∀ c ∈ cs, S.member c = true)
    (i m : Nat) : S.member (S.shareKeyFrom i m cs) = true := by
  induction cs generalizing m with
  | nil => exact L.member_one
  | cons c cs ih =>
    exact L.member_mul (L.member_power (hcs c (List.mem_cons_self ..)) _)
      (ih (fun c' hc' => hcs c' (List.mem_cons_of_mem _ hc')) _)

/-- A public share key built from members is a member. -/
theorem member_shareKey (L : S.Laws) {coeffs : List G} (hcoeffs : ∀ c ∈ coeffs, S.member c = true)
    (i : Nat) : S.member (S.shareKey coeffs i) = true :=
  L.member_shareKeyFrom hcoeffs i 0

/-- Recombined members are a member. -/
theorem member_recombine (L : S.Laws) : ∀ (ws : List Nat) {ds : List G},
    (∀ d ∈ ds, S.member d = true) → S.member (S.recombine ws ds) = true
  | [], _, _ => L.member_one
  | _ :: _, [], _ => L.member_one
  | w :: ws, d :: _, h =>
    L.member_mul (L.member_power (h d (List.mem_cons_self ..)) w)
      (L.member_recombine ws fun d' hd' => h d' (List.mem_cons_of_mem _ hd'))

/-! ## The weights -/

/-- The weights of a quorum of different indices below `q` sum to one modulo
    `q`. Weighted by a power of the indices that is positive and below the
    size of the quorum, they sum to zero. -/
theorem weight_sums (L : S.Laws) {quorum : List Nat} (hlt : ∀ i ∈ quorum, i < S.q)
    (hnodup : quorum.Nodup) {t : Nat} (ht : t < quorum.length) :
    (quorum.map fun i => lagrange S.q quorum i * i ^ t).sum % S.q = if t = 0 then 1 else 0 :=
  lagrange_sums L.one_lt_q L.inverse hlt hnodup ht

/-! ## The share keys recombine to the election key -/

private theorem recombine_mul (L : S.Laws) (w : Nat → Nat) {a b : Nat → G}
    (ha : ∀ i, S.member (a i) = true) (hb : ∀ i, S.member (b i) = true) (quorum : List Nat) :
    S.recombine (quorum.map w) (quorum.map fun i => S.mul (a i) (b i)) =
      S.mul (S.recombine (quorum.map w) (quorum.map a))
        (S.recombine (quorum.map w) (quorum.map b)) := by
  have hmem : ∀ (c : Nat → G), (∀ i, S.member (c i) = true) → ∀ is : List Nat,
      S.member (S.recombine (is.map w) (is.map c)) = true := fun c hc is =>
    L.member_recombine _ fun d hd => by
      obtain ⟨i, -, rfl⟩ := List.mem_map.mp hd
      exact hc i
  induction quorum with
  | nil => exact (L.mul_one L.member_one).symm
  | cons i is ih =>
    simp only [List.map_cons, recombine]
    rw [ih, L.mul_power (ha i) (hb i),
      L.mul_mul_mul_comm (L.member_power (ha i) _) (L.member_power (hb i) _) (hmem a ha is)
        (hmem b hb is)]

private theorem recombine_power (L : S.Laws) (w : Nat → Nat) {c : G} (hc : S.member c = true)
    (e : Nat → Nat) (quorum : List Nat) :
    S.recombine (quorum.map w) (quorum.map fun i => S.power c (e i)) =
      S.power c (quorum.map fun i => e i * w i).sum := by
  induction quorum with
  | nil => exact (L.power_zero hc).symm
  | cons i is ih =>
    simp only [List.map_cons, recombine, List.sum_cons]
    rw [ih, L.power_power hc, L.power_add hc]

/-- The product of `cs[t]` raised to the sum over the quorum of
    `i ^ (m + t) * r * w i`. -/
private def gathered (S : Suite G) (r : Nat) (w : Nat → Nat) (quorum : List Nat) :
    Nat → List G → G
  | _, [] => S.one
  | m, c :: cs =>
    S.mul (S.power c (quorum.map fun i => i ^ m * r * w i).sum) (gathered S r w quorum (m + 1) cs)

/-- Share keys raised to `r` and recombined with any weights, sorted by
    commitment. -/
private theorem recombine_shareKeys (L : S.Laws) (r : Nat) (w : Nat → Nat) (quorum : List Nat)
    {cs : List G} (hcs : ∀ c ∈ cs, S.member c = true) (m : Nat) :
    S.recombine (quorum.map w) (quorum.map fun i => S.power (S.shareKeyFrom i m cs) r) =
      gathered S r w quorum m cs := by
  induction cs generalizing m with
  | nil => exact (L.recombine_power w L.member_one (fun _ => r) quorum).trans (L.one_power _)
  | cons c cs ih =>
    have hc := hcs c (List.mem_cons_self ..)
    have hrest : ∀ c' ∈ cs, S.member c' = true := fun c' hc' =>
      hcs c' (List.mem_cons_of_mem _ hc')
    have hfun : (fun i => S.power (S.shareKeyFrom i m (c :: cs)) r) =
        fun i => S.mul (S.power c (i ^ m * r)) (S.power (S.shareKeyFrom i (m + 1) cs) r) :=
      funext fun i => by
        simp only [shareKeyFrom]
        rw [L.mul_power (L.member_power hc _) (L.member_shareKeyFrom hrest i (m + 1)),
          L.power_power hc]
    rw [hfun, L.recombine_mul w (fun i => L.member_power hc _)
        (fun i => L.member_power (L.member_shareKeyFrom hrest i (m + 1)) r),
      L.recombine_power w hc, ih hrest]
    rfl

private theorem exponent_sum (r m : Nat) (w : Nat → Nat) (quorum : List Nat) :
    (quorum.map fun i => i ^ m * r * w i).sum = r * (quorum.map fun i => w i * i ^ m).sum := by
  induction quorum with
  | nil => rfl
  | cons i is ih =>
    simp only [List.map_cons, List.sum_cons, ih, Nat.mul_add]
    rw [Nat.mul_comm (i ^ m) r, Nat.mul_assoc, Nat.mul_comm (i ^ m)]

/-- With the Lagrange weights, the commitments above the constant one drop
    out. -/
private theorem gathered_one (L : S.Laws) {quorum : List Nat} (hlt : ∀ i ∈ quorum, i < S.q)
    (hnodup : quorum.Nodup) (r : Nat) {cs : List G} (hcs : ∀ c ∈ cs, S.member c = true) :
    ∀ m, 0 < m → m + cs.length ≤ quorum.length →
      gathered S r (lagrange S.q quorum) quorum m cs = S.one := by
  induction cs with
  | nil => exact fun _ _ _ => rfl
  | cons c cs ih =>
    intro m hm hlen
    simp only [List.length_cons] at hlen
    have hexp : (quorum.map fun i => i ^ m * r * lagrange S.q quorum i).sum % S.q = 0 := by
      have hsum := L.weight_sums hlt hnodup (t := m) (by omega)
      rw [ite_eq_right (by omega)] at hsum
      rw [exponent_sum, Nat.mul_mod, hsum, Nat.mul_zero, Nat.zero_mod]
    simp only [gathered]
    rw [L.power_null (hcs c (List.mem_cons_self ..)) hexp,
      ih (fun c' hc' => hcs c' (List.mem_cons_of_mem _ hc')) (m + 1) (Nat.succ_pos m) (by omega),
      L.mul_one L.member_one]

/-- The public share keys of a quorum, raised to any exponent `r` and then to
    the weights of the quorum, multiply to the election key raised to `r`.

    `key :: rest` are the commitments to the coefficients of the sharing
    polynomial. They must be members, and none has to be a power of `g`. The
    quorum holds different indices below `q` and has at least as many
    guardians as the polynomial has coefficients. -/
theorem shareKeys_recombine (L : S.Laws) {key : G} {rest : List G} (hkey : S.member key = true)
    (hrest : ∀ c ∈ rest, S.member c = true) {quorum : List Nat} (hlt : ∀ i ∈ quorum, i < S.q)
    (hnodup : quorum.Nodup) (hlen : rest.length < quorum.length) (r : Nat) :
    S.recombine (S.weights quorum)
        (quorum.map fun i => S.power (S.shareKey (key :: rest) i) r) = S.power key r := by
  have hcs : ∀ c ∈ key :: rest, S.member c = true := fun c hc => by
    rcases List.mem_cons.mp hc with rfl | hc
    · exact hkey
    · exact hrest c hc
  have hexp : (quorum.map fun i => i ^ 0 * r * lagrange S.q quorum i).sum % S.q = r % S.q := by
    have hsum := L.weight_sums hlt hnodup (t := 0) (by omega)
    rw [ite_eq_left rfl] at hsum
    rw [exponent_sum, Nat.mul_mod, hsum, Nat.mul_one, Nat.mod_mod]
  have h := L.recombine_shareKeys r (lagrange S.q quorum) quorum hcs 0
  simp only [gathered] at h
  rw [L.power_congr hkey hexp, L.gathered_one hlt hnodup r hrest 1 Nat.one_pos (by omega),
    L.mul_one (L.member_power hkey r)] at h
  exact h

/-! ## The column equation -/

/-- An honest factor for a lifted encryption is the guardian's public share
    key raised to the nonce. -/
theorem honest_factor (L : S.Laws) {coeffs : List G} {i : Nat} {key : G} {r m : Nat} {d : G}
    (h : S.HonestShare coeffs i (S.lifted key r m) d) : d = S.power (S.shareKey coeffs i) r := by
  obtain ⟨w, hw, hd⟩ := h
  rw [hd, hw]
  show S.power (S.power S.g r) w = S.power (S.power S.g w) r
  rw [L.power_power L.member_g, L.power_power L.member_g, Nat.mul_comm]

/-- The column equation for a lifted encryption and honest factors of a quorum
    holds only for the encrypted number, both below `q`. `factors` holds one
    factor for every guardian of the quorum, in its order. -/
theorem honest_column (L : S.Laws) {key : G} {rest : List G} (hkey : S.member key = true)
    (hrest : ∀ c ∈ rest, S.member c = true) {quorum : List Nat} (hlt : ∀ i ∈ quorum, i < S.q)
    (hnodup : quorum.Nodup) (hlen : rest.length < quorum.length) {r m n : Nat} {factors : List G}
    (hsize : factors.length = quorum.length)
    (hshares : ∀ p ∈ quorum.zip factors,
      S.HonestShare (key :: rest) p.1 (S.lifted key r m) p.2)
    (hm : m < S.q) (hn : n < S.q)
    (hcol : S.mul (S.recombine (S.weights quorum) factors) (S.power S.g n) =
      (S.lifted key r m).b) : n = m := by
  have hfactors : factors = quorum.map fun i => S.power (S.shareKey (key :: rest) i) r :=
    eq_map_of_zip hsize fun p hp => L.honest_factor (hshares p hp)
  rw [hfactors, L.shareKeys_recombine hkey hrest hlt hnodup hlen] at hcol
  exact L.g_log hn hm (L.mul_left_cancel (L.member_power hkey r) (L.member_power L.member_g n)
    (L.member_power L.member_g m) hcol)

/-! ## The reported total -/

/-- The total of a column is the number of counted ciphertexts that encrypt
    one, given the statements of the proofs, for any quorum.

    `cts` are the counted ciphertexts of the column and their product is the
    ciphertext the guardians opened. `key :: rest` are the commitments to the
    sharing polynomial, all members. The quorum holds different indices below
    `q` and at least as many guardians as the polynomial has coefficients.
    Suppose every counted ciphertext encrypts zero or one under the election
    key and every factor is honest for its guardian. If `columnOK` accepts the
    total `n` with the weights of the quorum, for a turnout below `q` that is
    at least the number of counted ciphertexts, then `n` is the number of
    counted ciphertexts that encrypt one.

    The two suppositions are the statements of the selection proofs and of
    the share proofs. -/
theorem sound_total [BEq G] [LawfulBEq G] (L : S.Laws) {key : G} {rest : List G}
    (hkey : S.member key = true) (hrest : ∀ c ∈ rest, S.member c = true) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < S.q) (hnodup : quorum.Nodup) (hlen : rest.length < quorum.length)
    {cts : List (Cipher G)} (hbits : ∀ ct ∈ cts, S.EncryptsBit key ct) {turnout : Nat}
    (hcount : cts.length ≤ turnout) (hturnout : turnout < S.q) {factors : List G} {n : Nat}
    (hshares : ∀ p ∈ quorum.zip factors, S.HonestShare (key :: rest) p.1 (S.product cts) p.2)
    (hcheck : S.columnOK turnout (S.weights quorum) (S.product cts) factors n = true) :
    n = S.ones key cts := by
  obtain ⟨hn, hsize, hcol⟩ := columnOK_iff.mp hcheck
  obtain ⟨parts, rfl, hle⟩ := bits_parts hbits
  have hsum := sum_le_length hle
  rw [List.length_map] at hcount
  rw [weights, List.length_map] at hsize
  rw [L.product_lifted hkey] at hshares hcol
  rw [L.ones_parts hkey hle]
  exact L.honest_column hkey hrest hlt hnodup hlen hsize hshares (by omega) (by omega) hcol

/-- `sound_total` for one column of an accepted `columnsOK` check. `factors`
    are the entries at `k` of the share sets, in the order of the quorum. -/
theorem columns_sound [BEq G] [LawfulBEq G] (L : S.Laws) {key : G} {rest : List G}
    (hkey : S.member key = true) (hrest : ∀ c ∈ rest, S.member c = true) {quorum : List Nat}
    (hlt : ∀ i ∈ quorum, i < S.q) (hnodup : quorum.Nodup) (hlen : rest.length < quorum.length)
    {turnout : Nat} (hturnout : turnout < S.q) {aggregate : List (Cipher G)}
    {sets : List (List G)} {totals : List Nat}
    (hcheck : S.columnsOK turnout (S.weights quorum) aggregate sets totals = true) {k : Nat}
    {cts : List (Cipher G)} (hct : aggregate[k]? = some (S.product cts))
    (hbits : ∀ ct ∈ cts, S.EncryptsBit key ct) (hcount : cts.length ≤ turnout)
    {factors : List G} (hfactors : sets.map (fun set => set[k]?) = factors.map some)
    (hshares : ∀ p ∈ quorum.zip factors, S.HonestShare (key :: rest) p.1 (S.product cts) p.2)
    {n : Nat} (hn : totals[k]? = some n) : n = S.ones key cts := by
  obtain ⟨ds, hds, hcol⟩ := columnsOK_column hcheck hct hn
  have heq : factors = ds :=
    (List.map_inj_right fun _ _ => Option.some.inj).mp (hfactors.symm.trans hds)
  subst heq
  exact L.sound_total hkey hrest hlt hnodup hlen hbits hcount hturnout hshares hcol

end Laws
end SafeVote.Profile.Suite
