import SafeVote.Sig.MlDsa

/-! FIPS 204 Algorithm 30. Relate the bounded runtime loop to the sampler
state after each of its 298 iterations. -/
namespace SafeVote.Sig.MlSpec
open MlDsa

/-- Number accepted, SHAKE cursor, and partially filled polynomial. -/
abbrev Acc := Nat × Keccak.Sponge × Poly

/-- A rejected draw advances the cursor. Once all coefficients are present,
the sampler leaves the entire accumulator unchanged. -/
def step (a : Acc) : Acc :=
  if a.1 < 256 then
    let (candidate, ctx) := coefficientDraw a.2.1
    match candidate with
    | some c => (a.1 + 1, ctx, a.2.2.set! a.1 c)
    | none => (a.1, ctx, a.2.2)
  else a

def run (M : ByteArray) : Nat → Acc
  | 0 => (0, G.absorb M, Array.replicate 256 0)
  | n+1 => step (run M n)

private theorem fold_run (M : ByteArray) (n : Nat) :
    (List.range' 0 n).foldl (fun a _ => step a) (run M 0) = run M n := by
  induction n with
  | zero => rfl
  | succ k ih => rw [List.range'_concat, List.foldl_append, ih]; rfl

private theorem visit (xs : List Nat) (a : Acc) :
    (forIn (m := Id) xs a (fun _ a => pure (.yield (step a)))).run =
      xs.foldl (fun a _ => step a) a := by
  induction xs generalizing a with
  | nil => rfl
  | cons i is ih => rw [List.forIn_cons, List.foldl_cons]; exact ih _

theorem rej_loop (M : ByteArray) :
    RejNTTPoly M = if (run M 298).1 = 256 then some (run M 298).2.2 else none := by
  unfold RejNTTPoly
  simp only [Std.Legacy.Range.forIn_eq_forIn_range']
  let finish := fun (a : Acc) => if a.1 == 256 then some a.2.2 else none
  simp only [show ([:298] : Std.Legacy.Range).size = 298 by decide]
  change finish ((forIn (m := Id) (List.range' 0 298) (run M 0) _).run) = _
  let consume := fun f => finish ((forIn (m := Id) (List.range' 0 298) (run M 0) f).run)
  apply Eq.trans (b := consume (fun _ a => pure (.yield (step a))))
  · apply congrArg consume
    funext i a
    dsimp [step]
    split
    · cases coefficientDraw a.2.1 with
      | mk candidate ctx => cases candidate <;> rfl
    · rfl
  · dsimp only [consume]
    rw [visit, fold_run]
    simp [finish]

end SafeVote.Sig.MlSpec
