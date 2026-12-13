import SafeVote.Sig.MlDsa

/-! The bounded SampleInBall loop in FIPS 204 Algorithm 29. Both the candidate
index and the SHAKE cursor survive each draw. A rejected candidate stops the
sampler before either coefficient is written. -/
namespace SafeVote.Sig.MlSpec

abbrev BallDraw := Keccak.Sponge × Nat

def retry (i _ : Nat) (d : BallDraw) : Id (ForInStep BallDraw) :=
  if d.2 > i then
    let (again, next) := d.1.squeeze 1
    pure (.yield (next, again[0]!.toNat))
  else pure (.yield d)

def draws (i : Nat) (s : Keccak.Sponge) : BallDraw :=
  let (first, next) := s.squeeze 1
  (forIn [:121] (next, first[0]!.toNat) (retry i) : Id BallDraw).run

/-- Read one byte and retry at most 121 times while the index exceeds i. -/
def candidate (i : Nat) (s : Keccak.Sponge) : Nat × Keccak.Sponge :=
  (draws i s).swap

/-- The first draw supplies the initial byte. Each later iteration draws a
new byte only while the current index exceeds the bound. -/
theorem candidate_eq (i : Nat) (s : Keccak.Sponge) :
    candidate i s =
      (let (first, next) := s.squeeze 1
       ((List.range 121).foldl (fun (a : BallDraw) _ =>
         if a.2 > i then
           let (again, rest) := a.1.squeeze 1
           (rest, again[0]!.toNat)
         else a) (next, first[0]!.toNat)).swap) := by
  unfold candidate draws
  cases s.squeeze 1 with
  | mk first next =>
    dsimp only
    rw [Std.Legacy.Range.forIn_eq_forIn_range']
    let step := fun (a : BallDraw) =>
      if a.2 > i then
        let (again, rest) := a.1.squeeze 1
        (rest, again[0]!.toNat)
      else a
    have loop (xs : List Nat) (a : BallDraw) :
        (forIn xs a (retry i) : Id BallDraw).run = xs.foldl (fun acc _ => step acc) a := by
      induction xs generalizing a with
      | nil => rfl
      | cons j js ih =>
        rw [List.forIn_cons, List.foldl_cons]
        by_cases need : a.2 > i
        · cases h : a.1.squeeze 1 with
          | mk again rest => simpa [retry, step, need, h] using ih (rest, again[0]!.toNat)
        · simpa [retry, step, need] using ih a
    simpa only [List.range_eq_range', Std.Legacy.Range.size] using
      congrArg Prod.swap (loop (List.range 121) (next, first[0]!.toNat))

private abbrev Ball := MlDsa.IntPoly × Keccak.Sponge

def place (p : MlDsa.Params) (signs : Array Nat) (c : MlDsa.IntPoly) (i j : Nat) :
    MlDsa.IntPoly :=
  (c.set! i c[j]!).set! j (if signs[i + p.τ - 256]! == 1 then -1 else 1)

def ballStep (p : MlDsa.Params) (signs : Array Nat) (acc : Option Ball) (i : Nat) : Option Ball := do
  let (c, s) ← acc
  let (j, next) := candidate i s
  if j > i then none else some (place p signs c i j, next)

private abbrev Early := Option (Option MlDsa.IntPoly) × Ball

private def iter (p : MlDsa.Params) (signs : Array Nat) (i : Nat) (a : Early) : Id (ForInStep Early) :=
  let (j, next) := candidate i a.2.2
  if j > i then pure (.done (some none, a.2.1, next))
  else pure (.yield (none, place p signs a.2.1 i j, next))

private def finish (a : Early) : Option MlDsa.IntPoly := a.1.getD (some a.2.1)

private theorem fold_failed (p : MlDsa.Params) (signs : Array Nat) (xs : List Nat) :
    xs.foldl (ballStep p signs) none = none := by
  induction xs <;> simp [List.foldl, ballStep, *]

private theorem fold_eq (p : MlDsa.Params) (signs : Array Nat) (xs : List Nat) (c : MlDsa.IntPoly)
    (s : Keccak.Sponge) :
    finish (forIn xs (none,c,s) (iter p signs) : Id Early).run =
      (xs.foldl (ballStep p signs) (some (c,s))).map Prod.fst := by
  induction xs generalizing c s with
  | nil => rfl
  | cons i is ih =>
    rw [List.forIn_cons, List.foldl_cons]
    generalize eq : candidate i s = choice
    obtain ⟨j, next⟩ := choice
    by_cases above : j > i
    · simp [iter, ballStep, eq, above, fold_failed, finish]
    · simpa [iter, ballStep, eq, above] using ih (place p signs c i j) next

theorem ball_loop (p : MlDsa.Params) (M : ByteArray) :
    MlDsa.SampleInBall p M =
      (let (signs, afterSigns) := (MlDsa.H.absorb M).squeeze 8
       ((List.range' (256 - p.τ) (256 - (256 - p.τ))).foldl (ballStep p (MlDsa.BytesToBits signs))
          (some (Array.replicate 256 0, afterSigns))).map Prod.fst) := by
  unfold MlDsa.SampleInBall
  dsimp only
  cases (MlDsa.H.absorb M).squeeze 8 with
  | mk signs s =>
    let bits := MlDsa.BytesToBits signs
    change finish (forIn [256 - p.τ:256] (none, Array.replicate 256 0, s) (iter p bits) : Id Early).run = _
    rw [Std.Legacy.Range.forIn_eq_forIn_range']
    simpa only [Std.Legacy.Range.size, Nat.add_one_sub_one, Nat.div_one] using
      fold_eq p bits (List.range' (256 - p.τ) (256 - (256 - p.τ))) (Array.replicate 256 0) s

end SafeVote.Sig.MlSpec
