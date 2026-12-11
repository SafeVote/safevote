import SafeVote.Profile.Checked
import SafeVote.Format2.SumShares
import SafeVote.Format2.WriteInChunks

/-! Integer-suite opening of one text slot in the *final shuffled row* (§§6.7, 10.2).
The caller authenticates the election, ceremony, signed final stage and guardian
rows and derives the contest layout and first text position from the mix unit.
No input ballot digest or tracker is used. -/
namespace SafeVote.Format2.WriteInOpening
open Profile Cbor

structure Scope where
  code : Digest
  canvassRoot : Digest
  unit : Digest
  row : UInt64

/-- The absolute ciphertext index includes any preceding contests and mark columns. -/
def challenge (s : Scope) (t guardian : UInt64) (key : Bytes) (ct : Cipher)
    (f : SumShares.Factor) : Nat :=
  let commits := PublicProof.commitments g ct.a (num key) (num f.1) (SumShares.response f)
  let fields := Value.array [.bytes s.code.val, .bytes s.canvassRoot.val,
    .array [.text "open", .bytes s.unit.val, .uint s.row, .uint t], .uint guardian,
    .bytes key, ContestProof.ciphertext ct, .bytes f.1, ContestProof.commitment commits]
  int4096.challenge ("sv2/share".toUTF8.push 0 ++ Cbor.encode fields)

abbrev Row := Array (Bytes × Bytes)
abbrev Guardian := UInt64 × Array SumShares.Factor

private def factorAt (s : Scope) (keys : ElectionContext.Keys) (t : Nat)
    (ct : Cipher) (guardian : Guardian) : Check Nat := do
  let some key := keys.shareBytes[guardian.1.toNat - 1]? | throw "tally.quorum"
  let some f := guardian.2[t]? | throw "tally.quorum"
  if SumShares.valid f then
    if (SumShares.response f).c = challenge s t.toUInt64 guardian.1 key ct f then return num f.1
    else throw "proof.share"
  else throw "suite.element"

attribute [local irreducible] challenge SumShares.valid SumShares.response

private theorem factorAt_ok {s keys t ct guardian d} (ok : factorAt s keys t ct guardian = .ok d) :
    ∃ key f, keys.shareBytes[guardian.1.toNat - 1]? = some key ∧ guardian.2[t]? = some f ∧
      SumShares.valid f = true ∧
      (SumShares.response f).c = challenge s t.toUInt64 guardian.1 key ct f ∧ d = num f.1 := by
  unfold factorAt at ok
  split at ok
  next key hk =>
    split at ok
    next f hf =>
      split at ok
      next hv =>
        split at ok
        next hc => exact ⟨key, f, hk, hf, hv, hc, (Except.ok.inj ok).symm⟩
        next => cases ok
      next => cases ok
    next => cases ok
  next => cases ok

/-- Walk B = D·g^x incrementally. No unchecked plaintext hint or "no log" flag. -/
private def scan (target : Nat) (i candidate : Nat) : Nat → Option Nat
  | 0 => none
  | n+1 => if candidate = target then some i else scan target (i+1) (mul candidate g) n

private theorem scan_eq (mask target : Nat) (count i : Nat) :
    scan target i (mul mask (power g i)) count =
      (List.range' i count).find? (fun x => mul mask (power g x) == target) := by
  induction count generalizing i with
  | zero => rfl
  | succ n ih =>
    simp only [scan, List.range'_succ, List.find?_cons]
    split <;> rename_i h
    · simp [h]
    · simp [beq_eq_false_iff_ne.mpr h, mul_assoc, power_succ, ih]

def word (mask target : Nat) : Option Nat := scan target 0 (mul mask 1) 65536

private theorem word_eq (mask target : Nat) :
    word mask target = (List.range 65536).find? (fun x => mul mask (power g x) == target) := by
  simpa only [power_zero, List.range_eq_range', word] using scan_eq mask target 65536 0

private theorem find_some (mask target limit x : Nat)
    (ok : (List.range limit).find? (fun n => mul mask (power g n) == target) = some x) :
    x < limit ∧ mul mask (power g x) = target :=
  ⟨List.mem_range.mp (List.mem_of_find?_eq_some ok), eq_of_beq (List.find?_some (p := fun n => mul mask (power g n) == target) ok)⟩

theorem word_some {mask target x} (ok : word mask target = some x) :
    x < 65536 ∧ mul mask (power g x) = target :=
  find_some _ _ _ _ ((word_eq ..).symm.trans ok)

private theorem find_none (mask target limit : Nat) :
    (List.range limit).find? (fun x => mul mask (power g x) == target) = none ↔
    ∀ x < limit, mul mask (power g x) ≠ target := by
  simp only [List.find?_eq_none, List.mem_range, beq_iff_eq]

theorem word_none {mask target} : word mask target = none ↔
    ∀ x < 65536, mul mask (power g x) ≠ target := by
  rw [word_eq]
  exact find_none ..

/-- If the accepted factors are honest for the authenticated polynomial, a recovered
word equals the encrypted value. Fiat–Shamir acceptance alone does not prove honesty. -/
theorem honest_word {keys : ElectionContext.Keys} {rest quorum ds : List Nat} {r m x : Nat}
    (members : ∀ c ∈ rest, member c = true) (inRange : ∀ i ∈ quorum, i < q)
    (distinct : quorum.Nodup) (degree : rest.length < quorum.length) (count : ds.length = quorum.length)
    (honest : ∀ p ∈ quorum.zip ds,
      int4096.HonestShare (keys.joint :: rest) p.1 (int4096.lifted keys.joint r m) p.2)
    (small : m < q)
    (found : word (int4096.recombine (int4096.weights quorum) ds)
      (int4096.lifted keys.joint r m).b = some x) : x = m := by
  obtain ⟨bounded, eq⟩ := word_some found
  exact int4096_laws.honest_column keys.member members inRange distinct degree count honest small
    (Nat.lt_trans bounded (by change 65536 < q; rw [q_value]; decide)) eq

/-- Check every guardian's proof at the absolute row/column position and combine
the factors with the supplied quorum weights. Both marks and text use this mask. -/
def checkedMask (s : Scope) (keys : ElectionContext.Keys) (weights : List Nat)
    (row : Row) (guardians : List Guardian) (t : Nat) : Check (Nat × Nat) := do
  let some (a,b) := row[t]? | throw "tally.opened"
  require (a.size == 512 && b.size == 512) "suite.element"
  let ct : Cipher := ⟨num a, num b⟩
  require (PublicProof.publicMember ct.a && PublicProof.publicMember ct.b) "suite.element"
  let ds ← guardians.mapM (factorAt s keys t ct)
  return (int4096.recombine weights ds, ct.b)

private def openWord (s : Scope) (keys : ElectionContext.Keys) (weights : List Nat)
    (row : Row) (guardians : List Guardian) (t : Nat) : Check (Option UInt16) := do
  let (mask,b) ← checkedMask s keys weights row guardians t
  return (word mask b).map Nat.toUInt16

private theorem checkedMask_ok {s keys weights row guardians t mask beta}
    (ok : checkedMask s keys weights row guardians t = .ok (mask,beta)) :
    ∃ a b ds, row[t]? = some (a,b) ∧ a.size = 512 ∧ b.size = 512 ∧
      member (num a) = true ∧ member (num b) = true ∧
      guardians.mapM (factorAt s keys t ⟨num a,num b⟩) = .ok ds ∧
      mask = int4096.recombine weights ds ∧ beta = num b := by
  unfold checkedMask at ok
  split at ok
  next a b h =>
    obtain ⟨_,hw,rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_,hm,rest⟩ := Profile.Checked.bind_ok.mp rest
    obtain ⟨ds,verified,eq⟩ := Profile.Checked.bind_ok.mp rest
    simp only [Profile.Checked.require_ok, Bool.and_eq_true, beq_iff_eq] at hw hm
    cases eq
    exact ⟨a,b,ds,h,hw.1,hw.2,hm.1,hm.2,verified,rfl,rfl⟩
  next => cases ok

/-- The decoder sees the mask from the entire checked guardian column and the
actual beta from the final row. Both coordinates have canonical width and membership. -/
private theorem openWord_ok {s keys weights row guardians t out}
    (ok : openWord s keys weights row guardians t = .ok out) :
    ∃ a b ds, row[t]? = some (a,b) ∧ a.size = 512 ∧ b.size = 512 ∧
      member (num a) = true ∧ member (num b) = true ∧
      guardians.mapM (factorAt s keys t ⟨num a,num b⟩) = .ok ds ∧
      (word (int4096.recombine weights ds) (num b)).map Nat.toUInt16 = out := by
  unfold openWord at ok
  obtain ⟨⟨mask,beta⟩,opened,decoded⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨a,b,ds,h,aw,bw,am,bm,fs,rfl,rfl⟩ := checkedMask_ok opened
  exact ⟨a,b,ds,h,aw,bw,am,bm,fs,Except.ok.inj decoded⟩

def indices (guardians : List Guardian) := guardians.map (fun guardian => guardian.1.toNat)

/-- Result for one slot. Successful evaluation certifies the exact position and order
of the checked share-factor computations. A single undecodable word loses the name. -/
structure Checked (s : Scope) (keys : ElectionContext.Keys) (threshold : Nat)
    (layout : WriteInChunks.Layout) (first slot : Nat) (row : Row) (guardians : List Guardian) where
  quorum : 2 ≤ threshold ∧ guardians.length = threshold ∧
    (indices guardians).Nodup ∧
    ∀ a ∈ guardians, 1 ≤ a.1.toNat ∧ a.1.toNat ≤ keys.count.toNat ∧ a.2.size = row.size
  bounds : slot < layout.slots ∧ 0 < layout.maxBytes ∧
    first + layout.slots * layout.width ≤ row.size ∧ row.size < 2^64
  words : List (Option UInt16)
  checked : (List.range' (first + slot * layout.width) layout.width).mapM
    (openWord s keys (int4096.weights (indices guardians)) row guardians) = .ok words

def Checked.name {s keys threshold layout first slot row guardians}
    (v : Checked s keys threshold layout first slot row guardians) : Option String :=
  WriteInChunks.decodeName layout.maxBytes v.words

private theorem map_positions {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) : ys.length = xs.length ∧
    ∀ (i : Nat) (a : α), xs[i]? = some a → ∃ b, ys[i]? = some b ∧ f a = .ok b := by
  induction xs generalizing ys with
  | nil => cases ok; simp
  | cons x xs ih =>
    rw [List.mapM_cons] at ok
    obtain ⟨b, firstOk, rest⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨tail, restOk, final⟩ := Profile.Checked.bind_ok.mp rest
    cases final
    obtain ⟨len, next⟩ := ih restOk
    refine ⟨by simp [len], ?_⟩
    intro i a found
    cases i with
    | zero => cases found; exact ⟨b,rfl,firstOk⟩
    | succ i => exact next i a found

/-- Every interpolated factor came from the matching guardian at the same
absolute ciphertext position and passed the share equation there. -/
theorem checkedMask_cell {s keys weights row guardians t mask beta}
    (ok : checkedMask s keys weights row guardians t = .ok (mask,beta)) :
    ∃ a b ds, row[t]? = some (a,b) ∧ member (num a) = true ∧ member (num b) = true ∧
      ds.length = guardians.length ∧ mask = int4096.recombine weights ds ∧ beta = num b ∧
      ∀ (gi : Nat) (guardian : Guardian), guardians[gi]? = some guardian → ∃ key f,
        keys.shareBytes[guardian.1.toNat - 1]? = some key ∧ guardian.2[t]? = some f ∧
        SumShares.valid f = true ∧ (SumShares.response f).c =
          challenge s t.toUInt64 guardian.1 key ⟨num a,num b⟩ f ∧ ds[gi]? = some (num f.1) := by
  obtain ⟨a,b,ds,ct,_,_,am,bm,fs,hm,hb⟩ := checkedMask_ok ok
  obtain ⟨len,atGuardian⟩ := map_positions fs
  refine ⟨a,b,ds,ct,am,bm,len,hm,hb,?_⟩
  intro gi guardian hg
  obtain ⟨d,hd,verified⟩ := atGuardian gi guardian hg
  obtain ⟨key,f,hk,hf,valid,checked,rfl⟩ := factorAt_ok verified
  exact ⟨key,f,hk,hf,valid,checked,hd⟩

theorem Checked.width {s keys threshold layout first slot row guardians}
    (v : Checked s keys threshold layout first slot row guardians) : v.words.length = layout.width := by
  simpa using (map_positions v.checked).1

/-- Each recovered word comes from this exact final ciphertext. Each input to
the weighted product is the factor checked at that position under its guardian's key. -/
theorem Checked.chunk {s keys threshold layout first slot row guardians}
    (v : Checked s keys threshold layout first slot row guardians) {j : Nat} (h : j < layout.width) :
    let t := first + slot * layout.width + j
    ∃ (w : Option UInt16) (a b : Bytes) (ds : List Nat), v.words[j]? = some w ∧ row[t]? = some (a,b) ∧
      a.size = 512 ∧ b.size = 512 ∧ member (num a) = true ∧ member (num b) = true ∧
      ds.length = threshold ∧
      (∀ (gi : Nat) (guardian : Guardian), guardians[gi]? = some guardian → ∃ key f,
        keys.shareBytes[guardian.1.toNat - 1]? = some key ∧ guardian.2[t]? = some f ∧
        SumShares.valid f = true ∧ (SumShares.response f).c =
          challenge s t.toUInt64 guardian.1 key ⟨num a,num b⟩ f ∧ ds[gi]? = some (num f.1)) ∧
      (word (int4096.recombine (int4096.weights (indices guardians)) ds) (num b)).map
        Nat.toUInt16 = w := by
  dsimp only
  have pos := List.getElem?_range' (s := first + slot * layout.width) (step := 1) h
  simp only [Nat.one_mul] at pos
  obtain ⟨w, hw, opened⟩ := (map_positions v.checked).2 j _ pos
  obtain ⟨a,b,ds,ct,aw,bw,am,bm,matched,decoded⟩ := openWord_ok opened
  obtain ⟨len, atGuardian⟩ := map_positions matched
  refine ⟨w,a,b,ds,hw,ct,aw,bw,am,bm,len.trans v.quorum.2.1,?_,decoded⟩
  intro gi guardian hg
  obtain ⟨d,hd,ok⟩ := atGuardian gi guardian hg
  obtain ⟨key,f,hk,hf,valid,checked,rfl⟩ := factorAt_ok ok
  exact ⟨key,f,hk,hf,valid,checked,hd⟩

def verify (s : Scope) (keys : ElectionContext.Keys) (threshold : Nat)
    (layout : WriteInChunks.Layout) (first slot : Nat) (row : Row) (guardians : List Guardian) :
    Check (Checked s keys threshold layout first slot row guardians) := do
  if bounds : slot < layout.slots ∧ 0 < layout.maxBytes ∧
      first + layout.slots * layout.width ≤ row.size ∧ row.size < 2^64 then
    if quorum : 2 ≤ threshold ∧ guardians.length = threshold ∧
        (indices guardians).Nodup ∧
        ∀ a ∈ guardians, 1 ≤ a.1.toNat ∧ a.1.toNat ≤ keys.count.toNat ∧ a.2.size = row.size then
      match h : (List.range' (first + slot * layout.width) layout.width).mapM
          (openWord s keys (int4096.weights (indices guardians)) row guardians) with
      | .error e => throw e
      | .ok words => return ⟨quorum, bounds, words, h⟩
    else throw "tally.quorum"
  else throw "tally.opened"

end SafeVote.Format2.WriteInOpening
