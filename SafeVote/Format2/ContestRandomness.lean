import SafeVote.Format2.SimulationScan
import SafeVote.Format2.Nonce
import SafeVote.Format2.BallotPart
import SafeVote.Profile.ScalarAdd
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

/-- Each column needs an encryption nonce, a blinder and one scalar pair
    for each of the B + 1 public branches, including the honest one.
    A limit proof reuses the sum of encryption nonces. -/
def cost (shape : ContestShape) : Nat :=
  shape.columns * (4 + 2 * shape.bound) +
    if needsLimit shape then 3 + 2 * shape.votesAllowed else 0

/-- In a binary contest with C columns, the columns cost 6C and a required
    limit costs at most 3 + 2(C - 1). Sum across the whole style. -/
theorem binary_style_cost (shapes : List ContestShape)
    (binary : ∀ s ∈ shapes, s.bound = 1) :
    (shapes.map cost).sum ≤ 8 * (shapes.map ContestShape.columns).sum + shapes.length := by
  induction shapes with
  | nil => simp
  | cons s ss ih =>
    have rest := ih (fun t ht => binary t (List.mem_cons_of_mem _ ht))
    have single : cost s ≤ 8 * s.columns + 1 := by
      simp only [cost, needsLimit, binary s (by simp), Nat.mul_one]
      split
      · rename_i h
        simp only [Bool.and_eq_true, decide_eq_true_eq] at h
        omega
      · omega
    simp only [List.map_cons, List.sum_cons, List.length_cons]
    omega

/-- The audited binary profile allows 2,048 columns across 256 contests. -/
def profileBudget : Budget := ⟨2048, 8 * 2048 + 256⟩

/-- Even without framing, identifiers or text, a part must fit the 16 MiB
    wire cap. This lower bound does not replace checking the actual encoding. -/
def payloadFloor (s : Suite) (shape : ContestShape) : Nat :=
  let proofBytes := fun bound => 2 * (bound + 1) * s.spec.scalarBytes.toNat
  shape.columns * (2 * s.spec.eltBytes.toNat + proofBytes shape.bound) +
    if needsLimit shape then proofBytes shape.votesAllowed else 0

/-- One pair of scalar candidates per public branch. The prover masks in
    the actual answer at the mark after computing the transcript. -/
structure Draw (s : Suite) (bound : Nat) where
  nonce : Scalar s
  mark : Nat
  witness : Scalar s
  raw : List (Scalar s × Scalar s)
  fits : bound < 2^64
  bound_lt : bound < s.order
  mark_le : mark ≤ bound
  nonce_pos : 0 < nonce.val
  positive : 0 < witness.val
  rawCount : raw.length = bound + 1

/-- Compact specification for the generic range prover. The integer draft
    instead scans the entire raw list for both commitments and responses. -/
def Draw.sims {s : Suite} {bound : Nat} (d : Draw s bound) : List Profile.Response :=
  (d.raw.take d.mark ++ d.raw.drop (d.mark + 1)).map fun r => ⟨r.1.val, r.2.val⟩

theorem Draw.count {s : Suite} {bound : Nat} (d : Draw s bound) :
    d.sims.length = bound := by
  simp only [sims, List.length_map, List.length_append, List.length_take, List.length_drop, d.rawCount]
  have := d.mark_le
  omega

theorem Draw.valid {s : Suite} {bound : Nat} (d : Draw s bound) :
    ∀ r ∈ d.sims, r.c < s.order ∧ r.v < s.order := by
  intro r hr
  obtain ⟨pair, _, rfl⟩ := List.mem_map.mp hr
  exact ⟨pair.1.property, pair.2.property⟩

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
  have floor := Nat.mul_le_mul_right (4 + 2 * shape.bound) cols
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
    Scalar s × Scalar s :=
  let (c, v) := match purpose with
    | .selection j => (Use.selC j t, Use.selV j t)
    | .limit => (Use.limC t, Use.limV t)
  (derive s ctx c, derive s ctx v)

private theorem nonzero_iff {s : Suite} (x : Scalar s) : x.isZero ≠ true ↔ 0 < x.val :=
  (not_congr (Scalar.isZero_iff x)).trans Nat.pos_iff_ne_zero.symm

private def draw (s : Suite) (ctx : Context) (purpose : Purpose)
    (bound mark : Nat) (nonce : Scalar s) : Option (Draw s bound) :=
  if h : bound < s.order ∧ mark ≤ bound ∧ nonce.isZero ≠ true ∧ bound < 2^64 then
    match ok : prepare? s ctx purpose.blinder with
    | none => none
    | some witness =>
      let raw := SimulationScan.publicPairs (simulation s ctx purpose) bound
      some ⟨nonce, mark, witness, raw, h.2.2.2, h.1, h.2.1, (nonzero_iff nonce).mp h.2.2.1,
        (prepare_iff.mp ok).2 (by cases purpose <;> rfl), by simp [raw, SimulationScan.publicPairs]⟩
  else none

/-- Keep every intermediate integer-suite sum at 32 bytes. Only the final
    value is subject to the zero policy. P-384 retains its original reduction. -/
private def nonceSum (s : Suite) (nonces : List (Scalar s)) : Scalar s :=
  match s with
  | .int4096 => nonces.foldl Profile.Scalar256.add Profile.Scalar256.zero
  | .p384 => ⟨(nonces.map Scalar.val).sum % Suite.p384.order, Nat.mod_lt _ Suite.p384.order_pos⟩

private theorem foldAdd_val (xs : List Profile.Scalar256) (acc : Profile.Scalar256) :
    (xs.foldl Profile.Scalar256.add acc).val =
      (acc.val + (xs.map Profile.Scalar256.val).sum) % Profile.q := by
  induction xs generalizing acc with
  | nil =>
    rw [List.foldl_nil, List.map_nil, List.sum_nil, Nat.add_zero]
    exact (Nat.mod_eq_of_lt acc.lt).symm
  | cons x xs ih =>
    rw [List.foldl_cons, ih, Profile.Scalar256.add_val, Nat.mod_add_mod,
      List.map_cons, List.sum_cons, Nat.add_assoc]

private theorem nonceSum_val (s : Suite) (nonces : List (Scalar s)) :
    (nonceSum s nonces).val = (nonces.map Scalar.val).sum % s.order := by
  cases s with
  | int4096 =>
    change List Profile.Scalar256 at nonces
    change (nonces.foldl Profile.Scalar256.add Profile.Scalar256.zero).val =
      (nonces.map Profile.Scalar256.val).sum % Profile.q
    rw [foldAdd_val, Profile.Scalar256.zero_val, Nat.zero_add]
  | p384 => rfl

/-- Local preparation policy. A zero aggregate reveals the sum of the
    marks, including ranks, even if the format omits an aggregate proof. -/
def aggregate? (s : Suite) (nonces : List (Scalar s)) : Option (Scalar s) :=
  let n := nonceSum s nonces
  if n.isZero then none else some n

theorem aggregate_eq_reference (s : Suite) (nonces : List (Scalar s)) :
    (aggregate? s nonces).map Scalar.val =
      let n := (nonces.map Scalar.val).sum % s.order
      if n = 0 then none else some n := by
  simp only [aggregate?, Scalar.isZero_iff, nonceSum_val]
  split
  · rfl
  · exact congrArg some (nonceSum_val s nonces)

theorem aggregate_ok {s : Suite} {nonces : List (Scalar s)} {n : Scalar s}
    (h : aggregate? s nonces = some n) :
    n.val = (nonces.map Scalar.val).sum % s.order ∧ 0 < n.val := by
  unfold aggregate? at h
  dsimp only at h
  split at h
  · cases h
  · rename_i safe
    cases h
    exact ⟨nonceSum_val s nonces, (nonzero_iff _).mp safe⟩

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

private theorem draw_labels {s : Suite} {ctx : Context} {p : Purpose}
    {bound mark : Nat} {nonce : Scalar s} {d : Draw s bound}
    (ok : draw s ctx p bound mark nonce = some d) :
    d.witness = derive s ctx p.blinder ∧
      d.raw = SimulationScan.publicPairs (simulation s ctx p) bound := by
  unfold draw at ok
  split at ok
  · split at ok
    · cases ok
    · rename_i witness prepared
      cases ok
      exact ⟨(prepare_iff.mp prepared).1.symm, rfl⟩
  · cases ok

attribute [local irreducible] Nonce.derive SimulationScan.publicPairs in
/-- The blinder and every candidate, including the one masked out by the
    prover, use the original column and branch indices. The optional sum
    proof uses the separate limit labels. -/
theorem prepare_labels {s : Suite} {ctx : Context} {shape : ContestShape} {budget : Budget}
    {marks : List Nat} {c : Contest s shape}
    (ok : prepare s ctx shape budget marks = some c) :
    (∀ (j : Nat) (d : Draw s shape.bound), c.columns[j]? = some d →
      d.witness = derive s ctx (.selU j.toUInt64) ∧
      d.raw = SimulationScan.publicPairs (fun i =>
        (derive s ctx (.selC j.toUInt64 i), derive s ctx (.selV j.toUInt64 i))) shape.bound) ∧
    (∀ d : Draw s shape.votesAllowed, c.limit = some d →
      d.witness = derive s ctx .limU ∧
      d.raw = SimulationScan.publicPairs (fun i =>
        (derive s ctx (.limC i), derive s ctx (.limV i))) shape.votesAllowed) := by
  have size : marks.length = shape.columns := by
    rw [← (prepare_fields ok).1, List.length_map, c.count]
  simp only [prepare, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def] at ok
  repeat' obtain ⟨(_ : Unit), _, ok⟩ := ok
  obtain ⟨cols, hcols, _, _, ok⟩ := ok
  split at ok
  · rename_i count
    have column (j : Nat) (d : Draw s shape.bound) (found : cols[j]? = some d) :
        d.witness = derive s ctx (.selU j.toUInt64) ∧
        d.raw = SimulationScan.publicPairs (simulation s ctx (.selection j.toUInt64)) shape.bound := by
      have jlt : j < marks.length := by
        rw [size, ← count]
        exact (List.getElem?_eq_some_iff.mp found).choose
      have pair : marks.zipIdx[j]? = some (marks[j], j) := by
        simp [List.getElem?_eq_getElem jlt]
      obtain ⟨_, here, choose⟩ := draw_at hcols pair
      rw [found] at here
      cases here
      obtain ⟨_, _, drawn⟩ := Option.bind_eq_some_iff.mp choose
      exact draw_labels (p := .selection j.toUInt64) (ctx := ctx) drawn
    split at ok
    · obtain ⟨_, drawn, eq⟩ := Option.bind_eq_some_iff.mp ok
      cases eq
      refine ⟨column, ?_⟩
      intro d found
      cases found
      exact draw_labels (p := .limit) (ctx := ctx) drawn
    · cases ok
      exact ⟨column, by intro d found; cases found⟩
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

/-! ## When integer derivation succeeds -/

structure Fits (s : ContestShape) (b : Budget) : Prop where
  text : s.textCiphertexts = 0
  cols : 0 < s.columns
  bound : 0 < s.bound
  votes : 0 < s.votesAllowed
  rank : (!s.ranked || (s.votesAllowed == 1 && s.bound ≤ s.columns)) = true
  within : s.columns ≤ b.maxColumns.toNat
  votesFit : s.votesAllowed < 2^64
  work : cost s ≤ b.maxDerivations.toNat
  cap : b.maxDerivations.toNat ≤ profileBudget.maxDerivations.toNat

/-- Exact exceptional draws refused by the local preparation policy. -/
structure SafeDraws (ctx : Context) (shape : ContestShape) : Prop where
  nonce : ∀ i < shape.columns, 0 < (derive .int4096 ctx (.enc i.toUInt64)).val
  witness : ∀ i < shape.columns, 0 < (derive .int4096 ctx (.selU i.toUInt64)).val
  sum : 0 < ((List.range shape.columns).map fun i =>
    (derive .int4096 ctx (.enc i.toUInt64)).val).sum % Suite.int4096.order
  limit : needsLimit shape = true → 0 < (derive .int4096 ctx .limU).val

variable {s : ContestShape} {b : Budget}

theorem Fits.bounded (f : Fits s b) : s.bound < 2^64 ∧
    s.columns ≤ 8192 ∧ payloadFloor .int4096 s ≤ BallotPart.maxBytes := by
  have cap : cost s ≤ 16640 := Nat.le_trans f.work f.cap
  have small := Nat.le_mul_of_pos_left (4 + 2 * s.bound) f.cols
  unfold cost at cap
  change _ ∧ _ ∧ s.columns * (2 * 512 + 2 * (s.bound + 1) * 32) +
    (if needsLimit s then 2 * (s.votesAllowed + 1) * 32 else 0) ≤ 16 * 1024 * 1024
  simp only [Nat.mul_add, Nat.add_mul, Nat.mul_assoc, Nat.mul_left_comm s.columns 2, Nat.mul_comm s.bound 32, Nat.mul_left_comm s.columns 32] at cap small ⊢
  split <;> split at cap <;> first | contradiction | omega

private theorem make_draw {ctx : Context} {p : Purpose} {bound mark : Nat}
    {nonce : Scalar .int4096} (fits : bound < 2^64) (valid : mark ≤ bound)
    (positive : 0 < nonce.val) (blind : 0 < (derive .int4096 ctx p.blinder).val) :
    ∃ d, draw .int4096 ctx p bound mark nonce = some d ∧ d.nonce = nonce := by
  have order : 2^64 ≤ Suite.int4096.order := by rw [Suite.order, Profile.q_value]; decide
  have nonzero : prepare? .int4096 ctx p.blinder = some (derive .int4096 ctx p.blinder) :=
    prepare_iff.mpr ⟨rfl, fun _ => blind⟩
  unfold draw
  rw [dite_eq_left (And.intro (Nat.lt_of_lt_of_le fits order)
    ⟨valid, (nonzero_iff nonce).mpr positive, fits⟩)]
  split
  · rename_i miss
    exact nomatch nonzero.symm.trans miss
  · exact ⟨_, rfl, rfl⟩

private theorem map_nonces {α β γ : Type} {xs : List α} {f : α → Option β}
    (project : β → γ) (expected : α → γ)
    (ok : ∀ x ∈ xs, ∃ y, f x = some y ∧ project y = expected x) :
    ∃ ys, xs.mapM f = some ys ∧ ys.map project = xs.map expected := by
  induction xs with
  | nil => exact ⟨[], rfl, rfl⟩
  | cons x xs ih =>
    obtain ⟨y, one, eq⟩ := ok x (by simp)
    obtain ⟨ys, rest, same⟩ := ih (fun a ha => ok a (by simp [ha]))
    exact ⟨y :: ys, by simp [List.mapM_cons, one, rest], by simp [eq, same]⟩

theorem prepare_exists {ctx : Context} {marks : List Nat} (f : Fits s b)
    (same : ctx.contest = s.id) (safe : SafeDraws ctx s)
    (length : marks.length = s.columns) (valid : ∀ m ∈ marks, m ≤ s.bound)
    (total : s.ranked = false → marks.sum ≤ s.votesAllowed) :
    ∃ c, prepare .int4096 ctx s b marks = some c := by
  let step : Nat × Nat → Option (Draw .int4096 s.bound) := fun (m, j) => do
    let nonce ← prepare? .int4096 ctx (.enc j.toUInt64)
    draw .int4096 ctx (.selection j.toUInt64) s.bound m nonce
  let n := fun j : Nat => derive .int4096 ctx (.enc j.toUInt64)
  have ready : ∀ u ∈ marks.zipIdx, ∃ d, step u = some d ∧ d.nonce = n u.2 := by
    rintro ⟨m, j⟩ hu
    have hj : j < s.columns := by simpa [length] using List.snd_lt_of_mem_zipIdx hu
    have enc : prepare? .int4096 ctx (.enc j.toUInt64) =
        some (derive .int4096 ctx (.enc j.toUInt64)) :=
      prepare_iff.mpr ⟨rfl, fun _ => safe.nonce j hj⟩
    obtain ⟨d, drawn, eq⟩ := make_draw (ctx := ctx) (p := .selection j.toUInt64)
      f.bounded.1 (valid m (List.fst_mem_of_mem_zipIdx hu)) (safe.nonce j hj) (safe.witness j hj)
    exact ⟨d, by simp only [step, enc, Option.bind_eq_bind, Option.bind_some, drawn], eq⟩
  obtain ⟨cols, made, nonces⟩ := map_nonces Draw.nonce (n ∘ Prod.snd) ready
  have size := congrArg List.length nonces
  simp only [List.length_map, List.length_zipIdx, length] at size
  have pos : 0 < ((cols.map (·.nonce)).map Scalar.val).sum % Suite.int4096.order := by
    rw [nonces, ← List.map_map, List.zipIdx_map_snd, length, ← List.range_eq_range', List.map_map]
    simp only [Function.comp_def, n]
    exact safe.sum
  have sum : ∃ z, aggregate? .int4096 (cols.map (·.nonce)) = some z := by
    unfold aggregate?
    simp only [Scalar.isZero_iff, nonceSum_val, Nat.ne_of_gt pos, ite_false]
    exact ⟨_, rfl⟩
  obtain ⟨z, agg⟩ := sum
  have all : marks.all (· ≤ s.bound) = true := List.all_eq_true.mpr fun m hm => decide_eq_true (valid m hm)
  have sumOK : (s.ranked || decide (marks.sum ≤ s.votesAllowed)) = true := by
    cases r : s.ranked <;> simp [total, r]
  simp only [prepare, guard, same, f.text, f.cols, f.within, f.bound, f.votes, f.votesFit,
    f.work, f.bounded.2.2, f.rank, length, all, sumOK, beq_self_eq_true, decide_true,
    Bool.true_and, ite_true, Option.bind_eq_bind, Option.pure_def, Option.bind_some]
  simp only [step, Option.bind_eq_bind] at made
  rw [made]
  simp only [Option.bind_some, agg, dite_eq_left size]
  split
  · rename_i hl
    have rank : s.ranked = false := by simp [needsLimit] at hl; exact hl.1
    obtain ⟨d, ok, _⟩ := make_draw (p := .limit) (ctx := ctx) f.votesFit
      (total rank) (aggregate_ok agg).2 (safe.limit hl)
    rw [ok]
    exact ⟨_, rfl⟩
  · exact ⟨_, rfl⟩

/-! ## Necessary nonzero draws -/

private theorem draw_blinder {ctx : Context} {p : Purpose} {bound mark : Nat}
    {nonce : Scalar .int4096} {d : Draw .int4096 bound}
    (ok : draw .int4096 ctx p bound mark nonce = some d) :
    0 < (derive .int4096 ctx p.blinder).val := by
  unfold draw at ok
  split at ok
  · split at ok
    · cases ok
    · rename_i witness prepared
      rw [(prepare_iff.mp prepared).1]
      exact (prepare_iff.mp prepared).2 (by cases p <;> rfl)
  · cases ok

/-- The exact nonzero conditions hold on every successful preparation.
    The aggregate check is mandatory even when no limit proof is needed. -/
theorem prepare_safe {ctx : Context} {s : ContestShape} {b : Budget}
    {marks : List Nat} {c : Contest .int4096 s}
    (ok : prepare .int4096 ctx s b marks = some c) : SafeDraws ctx s := by
  have length : marks.length = s.columns := by
    rw [← (prepare_fields ok).1, List.length_map, c.count]
  simp only [prepare, Option.bind_eq_bind, Option.bind_eq_some_iff, Option.pure_def] at ok
  repeat' obtain ⟨(_ : Unit), _, ok⟩ := ok
  obtain ⟨cols, hcols, z, agg, ok⟩ := ok
  have atCol : ∀ i < s.columns, ∃ d, cols[i]? = some d ∧
      d.nonce = derive .int4096 ctx (.enc i.toUInt64) ∧
      0 < (derive .int4096 ctx (.selU i.toUInt64)).val := by
    intro i hi
    have inside : i < marks.length := length.symm ▸ hi
    have pair : marks.zipIdx[i]? = some (marks[i], i) := by
      simp [List.getElem?_eq_getElem inside]
    obtain ⟨d, found, hd⟩ := draw_at hcols pair
    obtain ⟨nonce, prepared, drawn⟩ := Option.bind_eq_some_iff.mp hd
    have positive := draw_blinder (p := .selection i.toUInt64) (ctx := ctx) drawn
    simp only [Purpose.blinder] at positive
    exact ⟨d, found, (draw_fields drawn).1.trans (prepare_iff.mp prepared).1.symm, positive⟩
  refine ⟨?_, ?_, ?_, ?_⟩
  · intro i hi
    obtain ⟨d, _, nonce, _⟩ := atCol i hi
    rw [← nonce]
    exact d.nonce_pos
  · intro i hi
    obtain ⟨_, _, _, positive⟩ := atCol i hi
    exact positive
  · split at ok
    · rename_i count
      have same : (cols.map (·.nonce)).map Scalar.val = (List.range s.columns).map
          (fun i => (derive .int4096 ctx (.enc i.toUInt64)).val) := by
        apply List.ext_getElem
        · simp [count]
        · intro i hi _
          have inside : i < s.columns := by simpa [count] using hi
          obtain ⟨d, here, nonce, _⟩ := atCol i inside
          obtain ⟨_, eq⟩ := List.getElem?_eq_some_iff.mp here
          simp only [List.getElem_map, List.getElem_range, eq, nonce]
      rw [← same, ← (aggregate_ok agg).1]
      exact (aggregate_ok agg).2
    · cases ok
  · intro needed
    split at ok
    · obtain ⟨_, drawn, _⟩ := Option.bind_eq_some_iff.mp ok
      have positive := draw_blinder (p := .limit) (ctx := ctx) drawn
      simpa only [Purpose.blinder] using positive
    · cases ok

end SafeVote.Format2.ContestRandomness
