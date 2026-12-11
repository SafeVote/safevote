import SafeVote.Format2.ShuffleExtraction

/-! Extract the representations tested by t1, t2, t3 and each chain link in
the integer shuffle verifier. A fork fixes the public inputs, batch and
commitments, and changes the final challenge. Each row's permuted response
pair supplies the same coefficient in t3, its chain link and each t4 column. -/
namespace SafeVote.Format2.ShuffleRepresentation
open Profile Cbor ShuffleCommitments ShuffleExtraction

structure Fork where
  first : Nat
  second : Nat
  first_lt : first < q
  second_lt : second < q
  distinct : first ≠ second

/-- Construct the challenge fork from the same scalar validity evidence that
    proof decoding returns. The alternative response need not hash to its own
    challenge in the fixed real-world oracle. -/
def Fork.ofBodies {n w : Nat} {a b : ShuffleProof.Body}
    (ha : ShuffleProof.Valid n w a) (hb : ShuffleProof.Valid n w b)
    (different : num a.challenge ≠ num b.challenge) : Fork :=
  ⟨num a.challenge, num b.challenge, (ha.scalars [a.challenge,a.sum,a.product,a.weighted] (by simp) _ (by simp)).2,
    (hb.scalars [b.challenge,b.sum,b.product,b.weighted] (by simp) _ (by simp)).2, different⟩

def Fork.inverse (ch : Fork) :=
  Nat.powMod ((ch.second + q - ch.first) % q) (q - 2) q

/-- Two canonical responses, independent of the base on which they act. -/
structure Answers where
  first : Nat
  second : Nat
  first_lt : first < q
  second_lt : second < q

def Answers.atBase (a : Answers) (b : Nat) (valid : member b = true) : Coordinate :=
  ⟨b, a.first, a.second, valid, a.first_lt, a.second_lt⟩

def Answers.extract (a : Answers) (ch : Fork) := coefficient ch.inverse a.first a.second

private theorem fields_injective {a b : Fields} (eq : a.value = b.value) : a = b := by
  cases a; cases b
  simp_all [Fields.value]

private theorem reconstruct_fields {head : Row} {tail next : List Row} {key h0 : Bytes}
    {generators : List Bytes} {body : ShuffleProof.Body} {batch : List Nat} {t : Value}
    (ok : reconstruct (head :: tail) next key (h0 :: generators) body batch = .ok t) :
    (commitmentFields (head :: tail) next head.length key h0 generators body batch).value = t := by
  unfold reconstruct at ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,_,ok⟩ := Checked.bind_ok.mp ok
  exact Checked.pure_ok.mp ok

/-- Equal full commitments from two successful reconstructions give equality
    of every named field, including the entire ordered column and link lists. -/
theorem fields_of_fork {head : Row} {tail next : List Row} {key h0 : Bytes}
    {generators : List Bytes} {a b : ShuffleProof.Body} {batch : List Nat} {t : Value}
    (first : reconstruct (head :: tail) next key (h0 :: generators) a batch = .ok t)
    (second : reconstruct (head :: tail) next key (h0 :: generators) b batch = .ok t) :
    commitmentFields (head :: tail) next head.length key h0 generators a batch =
      commitmentFields (head :: tail) next head.length key h0 generators b batch :=
  fields_injective ((reconstruct_fields first).trans (reconstruct_fields second).symm)

private theorem chain_prefix (previous e : Nat) (ds : List Bytes) (ss : List Nat)
    (rs : List Bytes) (acc : Array Value) (j : Nat) (earlier : j < acc.size) :
    (chainElements previous e ds ss rs acc).2[j]? = acc[j]? := by
  induction ds generalizing previous ss rs acc with
  | nil => rfl
  | cons here ds ih =>
    cases ss with
    | nil => rfl
    | cons response ss =>
      cases rs with
      | nil => rfl
      | cons link rs =>
        simp only [chainElements]
        rw [ih _ _ _ _ (by simp; omega)]
        simp [Array.getElem?_push, earlier, Nat.ne_of_lt earlier]

/-- The verifier emits one link per row, with the preceding D value (h0 for
    row zero). The index hypotheses come from the decoded vector lengths. -/
theorem chain_element_at {ds rs : List Bytes} {ss : List Nat}
    {prev e i base response : Nat} {here link : Bytes} (acc : Array Value)
    (hd : ds[i]? = some here) (hp : (prev :: ds.map num)[i]? = some base)
    (hs : ss[i]? = some response) (hr : rs[i]? = some link) :
    (chainElements prev e ds ss rs acc).2[acc.size + i]? =
      some (linkElement (num here) base e response (num link)) := by
  induction i generalizing ds ss rs prev acc with
  | zero =>
    cases ds <;> cases ss <;> cases rs <;> simp_all only [List.getElem?_nil,
      List.getElem?_cons_zero, reduceCtorEq, Option.some.injEq, Nat.add_zero]
    subst_vars
    rw [chainElements, chain_prefix _ _ _ _ _ _ _ (by simp)]
    simp
  | succ i ih =>
    cases ds <;> cases ss <;> cases rs <;> simp_all only [List.getElem?_nil,
      reduceCtorEq, List.getElem?_cons_succ, List.map_cons]
    rename_i d ds s ss r rs
    rw [chainElements]
    simpa only [Array.size_push, Nat.add_assoc, Nat.add_comm 1 i] using
      ih (acc.push (linkElement (num d) prev e s (num r))) hd hp hs hr

/-- The endpoint used by t2 is the last submitted D value when the response
    counts agree, and h0 for an empty chain. -/
theorem chain_last (previous e : Nat) (ds : List Bytes) (ss : List Nat)
    (rs : List Bytes) (acc : Array Value) (sc : ss.length = ds.length) (rc : rs.length = ds.length) :
    (chainElements previous e ds ss rs acc).1 = (ds.map num).getLastD previous := by
  induction ds generalizing previous ss rs acc with
  | nil => rfl
  | cons d ds ih =>
    cases ss <;> cases rs <;> simp_all only [List.length_nil, List.length_cons, Nat.succ.injEq,
      Nat.zero_ne_add_one]
    rw [chainElements, ih _ _ _ _ sc rc]
    cases ds <;> rfl

private theorem fold_member (xs : List Nat) (acc : Nat) (ok : member acc = true)
    (valid : ∀ x ∈ xs, member x = true) : member (xs.foldl mul acc) = true := by
  induction xs generalizing acc with
  | nil => exact ok
  | cons x xs ih =>
    exact ih _ (member_mul ok (valid x (by simp)))
      (fun y hy => valid y (by simp [hy]))

private theorem weighted_member (xs weights : List Nat) (valid : ∀ x ∈ xs, member x = true) :
    member (weightedProduct xs weights) = true := by
  have fold (entries : List (Nat × Nat)) (acc : Nat) (start : member acc = true)
      (ok : ∀ t ∈ entries, member t.1 = true) :
      member (entries.foldl (fun a t => mul a (power t.1 t.2)) acc) = true := by
    induction entries generalizing acc with
    | nil => exact start
    | cons x tail ih =>
      exact ih _ (member_mul start (member_power (ok x (by simp)) x.2))
        (fun y hy => ok y (by simp [hy]))
  exact fold _ _ int4096_laws.member_one (fun t ht => valid t.1 (List.of_mem_zip ht).1)

private theorem blinding_fork (ch : Fork) (a : Answers) (Y : Nat) (valid : member Y = true)
    (same : blindingElement Y ch.first a.first = blindingElement Y ch.second a.second) :
    Y = power g (a.extract ch) := by
  change Value.bytes (point (mul (power Y ch.first) (power g a.first))) =
    Value.bytes (point (mul (power Y ch.second) (power g a.second))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  let base := a.atBase g g_member
  have fit : ∀ f, product f [base] = power base.base (f base) := by
    intro f
    exact mul_one (power_lt _ _)
  have fork := extract_representation [base] valid ch.first_lt ch.second_lt ch.distinct (by
    rw [fit, fit, mul_comm _ (power Y ch.first), mul_comm _ (power Y ch.second)]; exact eq)
  exact fork.trans (fit _)

/-- The t1 fork opens the quotient of the commitment product by the
    generator product with the extracted sum blinding. -/
theorem sum_fork (ch : Fork) (a : Answers) (cs hs : List Nat)
    (validC : ∀ c ∈ cs, member c = true) (validH : ∀ h ∈ hs, member h = true)
    (same : blindingElement (sumStatement cs hs) ch.first a.first =
      blindingElement (sumStatement cs hs) ch.second a.second) :
    sumStatement cs hs = power g (a.extract ch) :=
  blinding_fork ch a _ (member_mul (fold_member cs 1 int4096_laws.member_one validC)
    (member_power (fold_member hs 1 int4096_laws.member_one validH) _)) same

/-- The t2 fork opens the end of the chain divided by the initial base to
    the batch-product exponent. -/
theorem end_fork (ch : Fork) (a : Answers) {last initial : Nat} (total : Nat)
    (validLast : member last = true) (validInitial : member initial = true)
    (same : blindingElement (endStatement last initial total) ch.first a.first =
      blindingElement (endStatement last initial total) ch.second a.second) :
    endStatement last initial total = power g (a.extract ch) :=
  blinding_fork ch a _ (member_mul validLast (member_power validInitial _)) same

private theorem weighted_coordinates (rows : List Coordinate) (f : Coordinate → Nat) :
    weightedProduct (rows.map Coordinate.base) (rows.map f) = product f rows := by
  have fold (xs : List Coordinate) (acc : Nat) (small : acc < p) :
      (((xs.map Coordinate.base).zip (xs.map f)).foldl
        (fun a t => mul a (power t.1 t.2)) acc) = mul acc (product f xs) := by
    induction xs generalizing acc with
    | nil => exact (mul_one small).symm
    | cons x xs ih =>
      simp only [List.map_cons, List.zip_cons_cons, List.foldl_cons, product]
      rw [ih _ (mul_lt _ _), mul_assoc]
  rw [weightedProduct, fold rows 1 one_lt_p]
  cases rows with
  | nil => exact mul_one one_lt_p
  | cons _ _ => exact one_mul (mul_lt _ _)

/-- From the actual encoded t3: the weighted permutation commitments open
    on g and the derived row generators with the same row coefficients used
    by the column extractor. -/
theorem weighted_fork (ch : Fork) (a : Answers) (cs batch : List Nat) (rows : List Coordinate)
    (validC : ∀ c ∈ cs, member c = true) (count : cs.length = batch.length)
    (size : rows.length = cs.length)
    (same : weightedElement cs batch (rows.map Coordinate.base) (rows.map Coordinate.first)
        ch.first a.first =
      weightedElement cs batch (rows.map Coordinate.base) (rows.map Coordinate.second)
        ch.second a.second) :
    (cs.zip batch).length = rows.length ∧
    weightedProduct cs batch = mul (power g (a.extract ch))
      (product (fun x => coefficient ch.inverse x.first x.second) rows) := by
  refine ⟨by simp [List.length_zip, ← count, size], ?_⟩
  let Y := weightedProduct cs batch
  change Value.bytes (point (mul (mul (power Y ch.first) (power g a.first))
      (weightedProduct (rows.map Coordinate.base) (rows.map Coordinate.first)))) =
    Value.bytes (point (mul (mul (power Y ch.second) (power g a.second))
      (weightedProduct (rows.map Coordinate.base) (rows.map Coordinate.second)))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  rw [weighted_coordinates, weighted_coordinates, mul_assoc, mul_assoc,
    mul_comm (power Y ch.first) _, mul_comm (power Y ch.second) _] at eq
  exact extract_representation (a.atBase g g_member :: rows)
    (weighted_member cs batch validC) ch.first_lt ch.second_lt ch.distinct eq

/-- The two extracted scalars open the chain link. Its exponent on the
    predecessor uses exactly this row's pair of permuted responses. -/
theorem link_fork (ch : Fork) (permuted link : Answers) {here previous : Nat}
    (validHere : member here = true) (validPrevious : member previous = true)
    (same : linkElement here previous ch.first permuted.first link.first =
      linkElement here previous ch.second permuted.second link.second) :
    here = mul (power g (link.extract ch)) (power previous (permuted.extract ch)) := by
  change Value.bytes (point (mul (mul (power here ch.first) (power previous permuted.first))
      (power g link.first))) =
    Value.bytes (point (mul (mul (power here ch.second) (power previous permuted.second))
      (power g link.second))) at same
  have eq := point_injective (mul_lt _ _) (mul_lt _ _) (Value.bytes.inj same)
  rw [mul_assoc, mul_assoc, mul_comm (power here ch.first) _,
    mul_comm (power here ch.second) _] at eq
  let a := permuted.atBase previous validPrevious
  let b := link.atBase g g_member
  have fit (f : Coordinate → Nat) : product f [a,b] =
      mul (power previous (f a)) (power g (f b)) := by
    simp only [product, a, b, Answers.atBase, mul_one (power_lt _ _)]
  have fork := extract_representation [a,b] validHere ch.first_lt ch.second_lt ch.distinct (by
    rw [fit,fit]; exact eq)
  exact fork.trans ((fit _).trans (mul_comm _ _))

/-- All three aggregate openings from one pair of complete reconstructed
    commitments. Row coordinates align the derived generators and both
    permuted-response arrays by position. The two forks share C and D. -/
theorem reconstructed_aggregates {head : Row} {tail next : List Row} {key h0 : Bytes}
    {generators : List Bytes} {a b : ShuffleProof.Body} {batch : List Nat} {t : Value}
    {n w : Nat} (rows : List Coordinate)
    (first : reconstruct (head :: tail) next key (h0 :: generators) a batch = .ok t)
    (second : reconstruct (head :: tail) next key (h0 :: generators) b batch = .ok t)
    (ha : ShuffleProof.Valid n w a) (hb : ShuffleProof.Valid n w b)
    (different : num a.challenge ≠ num b.challenge)
    (sameC : b.permutation = a.permutation) (sameD : b.chain = a.chain)
    (bases : rows.map Coordinate.base = generators.map num)
    (left : rows.map Coordinate.first = a.permuted.map num)
    (right : rows.map Coordinate.second = b.permuted.map num)
    (count : batch.length = n) (initialOK : member (num h0) = true) :
    let ch := Fork.ofBodies ha hb different
    let cs := a.permutation.map num
    let total := batch.foldl (fun acc u => (acc * u) % q) 1
    let last := (a.chain.map num).getLastD (num h0)
    sumStatement cs (generators.map num) = power g (coefficient ch.inverse (num a.sum) (num b.sum)) ∧
    endStatement last (num h0) total = power g (coefficient ch.inverse (num a.product) (num b.product)) ∧
    weightedProduct cs batch = mul (power g (coefficient ch.inverse (num a.weighted) (num b.weighted)))
      (product (fun x => coefficient ch.inverse x.first x.second) rows) := by
  intro ch cs total last
  let answers (x y : Bytes) (hx : x ∈ [a.challenge,a.sum,a.product,a.weighted])
      (hy : y ∈ [b.challenge,b.sum,b.product,b.weighted]) : Answers :=
    ⟨num x,num y,(ha.scalars _ (by simp) x hx).2,(hb.scalars _ (by simp) y hy).2⟩
  have validC : ∀ c ∈ cs, member c = true := by
    intro c hc
    obtain ⟨v,hv,rfl⟩ := List.mem_map.mp hc
    exact (ha.points a.permutation (by simp) v hv).2
  have validH : ∀ h ∈ generators.map num, member h = true := by
    rw [← bases]
    intro h hh
    obtain ⟨v,_,rfl⟩ := List.mem_map.mp hh
    exact v.member
  have validEnd : member last = true := by
    have mem : last ∈ num h0 :: a.chain.map num := List.getLastD_mem_cons
    rcases List.mem_cons.mp mem with eq | elem
    · rwa [eq]
    · obtain ⟨v,hv,eq⟩ := List.mem_map.mp elem
      rw [← eq]; exact (ha.points a.chain (by simp) v hv).2
  have fields := fields_of_fork first second
  have getLast (p : ShuffleProof.Body) (vp : ShuffleProof.Valid n w p) :
      (chainElements (num h0) (num p.challenge) p.chain (p.permuted.map num) p.links #[]).1 =
        (p.chain.map num).getLastD (num h0) :=
    chain_last _ _ _ _ _ _ (by rw [List.length_map, vp.counts.2.2.2.2,vp.counts.2.1])
      (vp.counts.2.2.2.1.trans vp.counts.2.1.symm)
  refine ⟨sum_fork ch (answers a.sum b.sum (by simp) (by simp)) cs _ validC validH ?_,
    end_fork ch (answers a.product b.product (by simp) (by simp)) total validEnd initialOK ?_, ?_⟩
  · simpa only [commitmentFields,sameC,cs,ch,Fork.ofBodies,answers] using congrArg Fields.t1 fields
  · have eq := congrArg Fields.t2 fields
    simp only [commitmentFields,getLast a ha,getLast b hb] at eq
    simpa only [sameD,ch,Fork.ofBodies,answers,last,total] using eq
  · apply (weighted_fork ch (answers a.weighted b.weighted (by simp) (by simp)) cs batch rows
      validC (by simp [cs,ha.counts.1,count]) (by
        have size := congrArg List.length left
        simpa [cs,ha.counts.1,ha.counts.2.2.2.2] using size) ?_).2
    simpa only [commitmentFields,cs,sameC,bases,left,right,ch,Fork.ofBodies,answers] using congrArg Fields.t3 fields

/-- One row of a fork of the complete verifier reconstruction. The acceptance
    premises determine the bytes of both commitments. The parser supplies the
    bounds of all six response and challenge scalars and the membership of D.
    The base is either the derived h0 or the preceding public D. -/
theorem reconstructed_link {head : Row} {tail next : List Row} {key h0 : Bytes}
    {generators : List Bytes} {a b : ShuffleProof.Body} {batch : List Nat} {t : Value}
    {n w i previous : Nat} {here s s' r r' : Bytes}
    (first : reconstruct (head :: tail) next key (h0 :: generators) a batch = .ok t)
    (second : reconstruct (head :: tail) next key (h0 :: generators) b batch = .ok t)
    (ha : ShuffleProof.Valid n w a) (hb : ShuffleProof.Valid n w b)
    (different : num a.challenge ≠ num b.challenge) (shared : b.chain = a.chain)
    (hd : a.chain[i]? = some here) (prev : (num h0 :: a.chain.map num)[i]? = some previous)
    (initialOK : member (num h0) = true)
    (hs : a.permuted[i]? = some s) (hs' : b.permuted[i]? = some s')
    (hr : a.links[i]? = some r) (hr' : b.links[i]? = some r') :
    let ch := Fork.ofBodies ha hb different
    num here = mul (power g (coefficient ch.inverse (num r) (num r')))
      (power previous (coefficient ch.inverse (num s) (num s'))) := by
  intro ch
  let permuted : Answers := ⟨num s, num s',
    (ha.scalars a.permuted (by simp) _ (List.mem_of_getElem? hs)).2,
    (hb.scalars b.permuted (by simp) _ (List.mem_of_getElem? hs')).2⟩
  let link : Answers := ⟨num r, num r',
    (ha.scalars a.links (by simp) _ (List.mem_of_getElem? hr)).2,
    (hb.scalars b.links (by simp) _ (List.mem_of_getElem? hr')).2⟩
  have one := chain_element_at (e := num a.challenge) #[] hd prev
    (show (a.permuted.map num)[i]? = some (num s) by simp [hs]) hr
  have two := chain_element_at (e := num b.challenge) #[]
    (show b.chain[i]? = some here by simpa only [shared] using hd)
    (show (num h0 :: b.chain.map num)[i]? = some previous by simpa only [shared] using prev)
    (show (b.permuted.map num)[i]? = some (num s') by simp [hs']) hr'
  have eq := congrArg (fun f : Fields => f.links[i]?) (fields_of_fork first second)
  change (chainElements (num h0) (num a.challenge) a.chain (a.permuted.map num) a.links #[]).2.toList[i]? =
    (chainElements (num h0) (num b.challenge) b.chain (b.permuted.map num) b.links #[]).2.toList[i]? at eq
  simp only [Array.size_empty, Nat.zero_add] at one two
  simp only [Array.getElem?_toList] at eq
  have memberPrevious : member previous = true := by
    rcases List.mem_cons.mp (List.mem_of_getElem? prev) with eq | found
    · rwa [eq]
    · obtain ⟨v,hv,eq⟩ := List.mem_map.mp found
      rw [← eq]; exact (ha.points a.chain (by simp) v hv).2
  exact link_fork ch permuted link (ha.points a.chain (by simp) _ (List.mem_of_getElem? hd)).2
    memberPrevious (Option.some.inj (one.symm.trans (eq.trans two)))

end SafeVote.Format2.ShuffleRepresentation
