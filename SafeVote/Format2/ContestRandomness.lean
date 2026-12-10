import SafeVote.Format2.Nonce
import SafeVote.Format2.BallotPart
import SafeVote.Profile.Suite.Limit

/-! # Private randomness for one draft contest (§§3.5, 6.4–6.6)

The effective shape, H_B and mark order must come from the same authenticated
style. Indices start at zero. This research constructor is variable-time and
the result contains the marks. Neither inputs nor outputs belong in the log.
The suite prover below is used to state the randomness preconditions only.
Its existing challenge encoding is not the draft transcript. -/

namespace SafeVote.Format2.ContestRandomness
open Nonce

/-- Caller resource caps, independent of the record's own declarations. -/
structure Budget where
  maxColumns : UInt64
  maxDerivations : UInt64

def needsLimit (shape : ContestShape) : Bool :=
  !shape.ranked && shape.votesAllowed < shape.columns * shape.bound

/-- One encryption and one witness per column plus two scalar draws per
    simulated branch. A limit proof reuses the sum of encryption nonces. -/
def cost (shape : ContestShape) : Nat :=
  shape.columns * (2 + 2 * shape.bound) +
    if needsLimit shape then 1 + 2 * shape.votesAllowed else 0

/-- Even without framing, identifiers or text, a part must fit the 16 MiB
    wire cap. This lower bound does not replace checking the actual encoding. -/
def payloadFloor (s : Suite) (shape : ContestShape) : Nat :=
  let proofBytes := fun bound => 2 * (bound + 1) * s.spec.scalarBytes.toNat
  shape.columns * (2 * s.spec.eltBytes.toNat + proofBytes shape.bound) +
    if needsLimit shape then proofBytes shape.votesAllowed else 0

/-- Exact argument shape of `Profile.Suite.limitProve`, including the
    honest branch position and only the simulated responses. -/
structure Draw (s : Suite) (bound : Nat) where
  nonce : Scalar s
  mark : Nat
  witness : Scalar s
  sims : List Profile.Response
  bound_lt : bound < s.order
  mark_le : mark ≤ bound
  nonce_pos : 0 < nonce.val
  positive : 0 < witness.val
  count : sims.length = bound
  valid : ∀ r ∈ sims, r.c < s.order ∧ r.v < s.order

/-- Every draw clears all randomness checks in the existing range prover
    for any group with the same order. This is not a proof of the challenge. -/
theorem Draw.prover_readyWith {s : Suite} {bound : Nat} (d : Draw s bound)
    {G : Type} (group : Profile.Suite G) (order : group.q = s.order)
    (challenge : Profile.Suite.RangeChallenge G) (key : G) :
    ∃ rs, group.limitProveWith challenge key bound d.nonce.val d.mark d.witness.val d.sims = .ok rs := by
  have all : d.sims.all group.validResponse = true := by
    apply List.all_eq_true.mpr
    intro r hr
    exact Profile.Suite.validResponse_iff.mpr (order.symm ▸ d.valid r hr)
  unfold Profile.Suite.limitProveWith
  simp only [all, order, d.bound_lt, d.mark_le, d.count, d.positive, d.witness.property,
    decide_true, beq_self_eq_true, Bool.and_true, ↓reduceIte]
  exact ⟨_, rfl⟩

/-- Specialize readiness to the suite's original transcript. -/
theorem Draw.prover_ready {s : Suite} {bound : Nat} (d : Draw s bound)
    {G : Type} (group : Profile.Suite G) (order : group.q = s.order)
    (context : ByteArray) (key : G) :
    ∃ rs, group.limitProve context key bound d.nonce.val d.mark d.witness.val d.sims = .ok rs := by
  exact d.prover_readyWith group order (group.defaultRangeChallenge context) key

/-- With the existing algebraic prover and verifier, the generated branch
    inputs admit an accepted proof for the encrypted mark. This statement
    assumes the group's laws and a member key, and uses its own challenge. -/
theorem Draw.prover_accepted {s : Suite} {bound : Nat} (d : Draw s bound)
    {G : Type} {group : Profile.Suite G} (laws : group.Laws) (order : group.q = s.order)
    (context : ByteArray) {key : G} (member : group.member key = true) :
    ∃ rs, group.limitProve context key bound d.nonce.val d.mark d.witness.val d.sims = .ok rs ∧
      group.limitOK context key (group.lifted key d.nonce.val d.mark) bound rs = true := by
  obtain ⟨rs, ok⟩ := d.prover_ready group order context key
  exact ⟨rs, ok, laws.limitProve_accepted member ok⟩

structure Contest (s : Suite) (shape : ContestShape) where
  columns : List (Draw s shape.bound)
  limit : Option (Draw s shape.votesAllowed)
  count : columns.length = shape.columns
  presence : limit.isSome = needsLimit shape

/-- Keep the original branch numbers when skipping the honest one. -/
def simulatedIndex (mark i : Nat) := if i < mark then i else i + 1

theorem simulatedIndex_ok {mark i bound : Nat} (hi : i < bound) :
    simulatedIndex mark i ≤ bound ∧ simulatedIndex mark i ≠ mark := by
  unfold simulatedIndex
  split <;> omega

theorem simulatedIndex_strict (mark : Nat) {i j : Nat} (h : i < j) :
    simulatedIndex mark i < simulatedIndex mark j := by
  unfold simulatedIndex
  split <;> split <;> omega

/-- A caller budget expressed in uint64 draws also bounds the indices.
    No selection can wrap around to another branch's nonce label. -/
theorem simulatedIndex_fits {shape : ContestShape} {budget : Budget} {i mark : Nat}
    (cols : 0 < shape.columns) (work : cost shape ≤ budget.maxDerivations.toNat)
    (hi : i < shape.bound) :
    (simulatedIndex mark i).toUInt64.toNat = simulatedIndex mark i := by
  have floor := Nat.mul_le_mul_right (2 + 2 * shape.bound) cols
  have small := budget.maxDerivations.toNat_lt
  have le := (simulatedIndex_ok (mark := mark) hi).1
  unfold cost at work
  rw [UInt64.toNat_ofNat', Nat.mod_eq_of_lt (by omega)]

private inductive Purpose where
  | selection (column : UInt64)
  | limit

private def Purpose.blinder : Purpose → Use
  | .selection j => .selU j
  | .limit => .limU

private def simulation (s : Suite) (ctx : Context) (purpose : Purpose) (t : UInt64) :
    Profile.Response :=
  let (c, v) := match purpose with
    | .selection j => (Use.selC j t, Use.selV j t)
    | .limit => (Use.limC t, Use.limV t)
  ⟨(derive s ctx c).val, (derive s ctx v).val⟩

private def draw (s : Suite) (ctx : Context) (purpose : Purpose)
    (bound mark : Nat) (nonce : Scalar s) : Option (Draw s bound) :=
  if h : bound < s.order ∧ mark ≤ bound ∧ 0 < nonce.val then
    match ok : prepare? s ctx purpose.blinder with
    | none => none
    | some witness =>
      let sims := (List.range bound).map fun i =>
        simulation s ctx purpose (simulatedIndex mark i).toUInt64
      some ⟨nonce, mark, witness, sims, h.1, h.2.1, h.2.2,
        (prepare_iff.mp ok).2 (by cases purpose <;> rfl), by simp [sims], by
          intro r hr
          obtain ⟨i, _, rfl⟩ := List.mem_map.mp hr
          cases purpose <;> exact ⟨(derive _ _ _).property, (derive _ _ _).property⟩⟩
  else none

/-- Local preparation policy. A zero aggregate reveals the sum of the
    marks, including ranks, even if the format omits an aggregate proof. -/
def aggregate? (s : Suite) (nonces : List (Scalar s)) : Option (Scalar s) :=
  let n := (nonces.map Subtype.val).sum % s.order
  if n == 0 then none else some ⟨n, Nat.mod_lt _ s.order_pos⟩

theorem aggregate_ok {s : Suite} {nonces : List (Scalar s)} {n : Scalar s}
    (h : aggregate? s nonces = some n) :
    n.val = (nonces.map Subtype.val).sum % s.order ∧ 0 < n.val := by
  unfold aggregate? at h
  dsimp only at h
  split at h
  · cases h
  · rename_i safe
    cases h
    simp only [beq_iff_eq] at safe
    exact ⟨rfl, Nat.pos_of_ne_zero safe⟩

/-- Check all dimensions before constructing ranges. The shape records only
    a total text ciphertext count, so it cannot locate individual text chunks. -/
def prepare (s : Suite) (ctx : Context) (shape : ContestShape) (budget : Budget)
    (marks : List Nat) : Option (Contest s shape) := do
  guard (ctx.contest == shape.id && shape.textCiphertexts == 0)
  guard (0 < shape.columns && shape.columns ≤ budget.maxColumns.toNat &&
    0 < shape.bound && 0 < shape.votesAllowed && shape.votesAllowed < 2^64 &&
    cost shape ≤ budget.maxDerivations.toNat)
  guard (payloadFloor s shape ≤ BallotPart.maxBytes)
  guard (!shape.ranked || (shape.votesAllowed == 1 && shape.bound ≤ shape.columns))
  guard (marks.length == shape.columns && marks.all (· ≤ shape.bound))
  let total := marks.sum
  guard (shape.ranked || total ≤ shape.votesAllowed)
  let columns ← marks.zipIdx.mapM fun (mark, j) => do
    let nonce ← prepare? s ctx (.enc j.toUInt64)
    draw s ctx (.selection j.toUInt64) shape.bound mark nonce
  let aggregate ← aggregate? s (columns.map (·.nonce))
  if h : columns.length = shape.columns then
    if hl : needsLimit shape then
      let limit ← draw s ctx .limit shape.votesAllowed total aggregate
      return ⟨columns, some limit, h, hl.symm⟩
    else
      return ⟨columns, none, h, by simp [hl]⟩
  else none

private theorem draw_fields {s : Suite} {ctx : Context} {purpose : Purpose}
    {bound mark : Nat} {nonce : Scalar s} {d : Draw s bound}
    (ok : draw s ctx purpose bound mark nonce = some d) :
    d.nonce = nonce ∧ d.mark = mark := by
  unfold draw at ok
  split at ok
  · split at ok
    · cases ok
    · cases ok
      exact ⟨rfl, rfl⟩
  · cases ok

private theorem column_marks {s : Suite} {bound : Nat}
    {f : Nat × Nat → Option (Draw s bound)} {xs : List (Nat × Nat)}
    {ds : List (Draw s bound)} (ok : xs.mapM f = some ds)
    (keeps : ∀ x d, f x = some d → d.mark = x.1) :
    ds.map Draw.mark = xs.map Prod.fst := by
  induction xs generalizing ds with
  | nil =>
    simp only [List.mapM_nil, Option.pure_def, Option.some.injEq] at ok
    subst ds
    rfl
  | cons x xs ih =>
    simp only [List.mapM_cons, Option.bind_eq_bind, Option.bind_eq_some_iff,
      Option.pure_def, Option.some.injEq] at ok
    obtain ⟨d, hd, tail, ht, rfl⟩ := ok
    rw [List.map_cons, List.map_cons, keeps x d hd, ih ht]

private theorem draw_at {α β : Type} {f : α → Option β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = some ys) {j : Nat} {x : α} (atIndex : xs[j]? = some x) :
    ∃ y, ys[j]? = some y ∧ f x = some y := by
  induction xs generalizing ys j with
  | nil => simp at atIndex
  | cons a rest ih =>
    simp only [List.mapM_cons, Option.bind_eq_bind, Option.bind_eq_some_iff,
      Option.pure_def, Option.some.injEq] at ok
    obtain ⟨b, first, tail, next, rfl⟩ := ok
    cases j with
    | zero =>
      simp at atIndex
      subst a
      exact ⟨b, rfl, first⟩
    | succ i => exact ih next (j := i) atIndex

/-- A prepared column retains its mark and uses the nonzero encryption
    nonce for that exact index. The index fits the derivation label without
    wrapping. This does not assume distinct outputs of the hash. -/
theorem prepare_column {s : Suite} {ctx : Context} {shape : ContestShape} {budget : Budget}
    {marks : List Nat} {c : Contest s shape} {j mark : Nat}
    (ok : prepare s ctx shape budget marks = some c) (atMark : marks[j]? = some mark) :
    ∃ d, c.columns[j]? = some d ∧ d.mark = mark ∧
      d.nonce = Nonce.derive s ctx (.enc j.toUInt64) ∧ j < 2^64 := by
  simp only [prepare, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def] at ok
  obtain ⟨_, _, _, bounds, ok⟩ := ok
  repeat' obtain ⟨(_ : Unit), _, ok⟩ := ok
  obtain ⟨cols, hcols, _, _, ok⟩ := ok
  have atPair : marks.zipIdx[j]? = some (mark, j) := by simp [atMark]
  obtain ⟨d, atDraw, hd⟩ := draw_at hcols atPair
  obtain ⟨nonce, prepared, drawn⟩ := Option.bind_eq_some_iff.mp hd
  obtain ⟨sameNonce, sameMark⟩ := draw_fields drawn
  have index : j < cols.length := (List.getElem?_eq_some_iff.mp atDraw).choose
  have same : c.columns = cols := by
    split at ok
    · split at ok
      · obtain ⟨_, _, eq⟩ := Option.bind_eq_some_iff.mp ok
        cases eq
        rfl
      · cases ok
        rfl
    · cases ok
  refine ⟨d, same.symm ▸ atDraw, sameMark, sameNonce.trans (prepare_iff.mp prepared).1.symm, ?_⟩
  rw [← same, c.count] at index
  simp [guard] at bounds
  have fits := budget.maxColumns.toNat_lt
  omega

/-- Preparation preserves the marks in order. Whenever there is a limit
    draw, its mark is the original total and its nonce is the reduced sum
    of the encryption nonces of these very columns. -/
theorem prepare_fields {s : Suite} {ctx : Context} {shape : ContestShape} {budget : Budget}
    {marks : List Nat} {c : Contest s shape}
    (ok : prepare s ctx shape budget marks = some c) :
    c.columns.map Draw.mark = marks ∧
      ∀ d, c.limit = some d → d.mark = marks.sum ∧
        d.nonce.val = (c.columns.map fun col => col.nonce.val).sum % s.order := by
  simp only [prepare, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def] at ok
  -- Discard the successful guards, keeping both data-producing steps.
  repeat' obtain ⟨(_ : Unit), _, ok⟩ := ok
  obtain ⟨cols, hcols, n, hn, ok⟩ := ok
  have hmarks : cols.map Draw.mark = marks := by
    rw [column_marks hcols, List.zipIdx_map_fst]
    intro x d hd
    obtain ⟨_, _, hdraw⟩ := Option.bind_eq_some_iff.mp hd
    exact (draw_fields hdraw).2
  split at ok
  · split at ok
    · obtain ⟨limit, hdraw, eq⟩ := Option.bind_eq_some_iff.mp ok
      cases eq
      refine ⟨hmarks, ?_⟩
      intro d hd
      cases hd
      obtain ⟨nonce, mark⟩ := draw_fields hdraw
      refine ⟨mark, ?_⟩
      rw [nonce]
      simpa only [List.map_map, Function.comp_def] using (aggregate_ok hn).1
    · cases ok
      exact ⟨hmarks, by intro d hd; cases hd⟩
  · cases ok

/-- The ciphertext for which the limit prover prepares its proof is exactly
    the product a verifier obtains from the encrypted columns. -/
theorem prepare_product {s : Suite} {ctx : Context} {shape : ContestShape} {budget : Budget}
    {marks : List Nat} {c : Contest s shape} {d : Draw s shape.votesAllowed}
    (ok : prepare s ctx shape budget marks = some c) (limit : c.limit = some d)
    {G : Type} {group : Profile.Suite G} (laws : group.Laws) (order : group.q = s.order)
    {key : G} (member : group.member key = true) :
    group.product (c.columns.map fun col => group.lifted key col.nonce.val col.mark) =
      group.lifted key d.nonce.val d.mark := by
  obtain ⟨hmarks, hlimit⟩ := prepare_fields ok
  obtain ⟨mark, nonce⟩ := hlimit d limit
  have product := laws.product_lifted member (c.columns.map fun col => (col.nonce.val, col.mark))
  simp only [List.map_map, Function.comp_def] at product
  have mod_order (n : Nat) : n % s.order = n % group.q := by rw [order]
  rw [product, hmarks, mark, nonce, mod_order]
  unfold Profile.Suite.lifted
  rw [← laws.power_order laws.member_g, ← laws.power_order member]

end SafeVote.Format2.ContestRandomness
