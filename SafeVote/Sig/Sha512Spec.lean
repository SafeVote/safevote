import SafeVote.Sig.Sha512Blocks
import SafeVote.Sig.Sha512Initial
import SafeVote.Sig.Sha512Output
import SafeVote.Sig.Sha512PadSpec
import SafeVote.Sig.Sha512Round
import SafeVote.Sig.Sha512Schedule

/-! FIPS 180-4 §§6.4–6.5 for byte strings. The reference uses 64-bit
vectors, a recursive message schedule and the eight working variables.
The equality holds for every input. FIPS specifies the result for messages
shorter than 2^128 bits. See `padded_fips` for that bound. -/

namespace SafeVote.Sig.Sha512Spec

def rounds (P : ByteArray) (i : Nat) (H : State) : State :=
  (List.range 80).foldl (fun v t => step v (roundK t) (schedule P i t)) H

def combine (H v : State) : State :=
  ⟨v.a + H.a, v.b + H.b, v.c + H.c, v.d + H.d,
   v.e + H.e, v.f + H.f, v.g + H.g, v.h + H.h⟩

def compress (P : ByteArray) (H : State) (i : Nat) : State :=
  combine H (rounds P i H)

def finalState (H : State) (M : ByteArray) : State :=
  let P := padded M
  (List.range (P.size / 128)).foldl (compress P) H

def digest512 (M : ByteArray) : ByteArray := output512 (finalState initial512 M)
def digest384 (M : ByteArray) : ByteArray := output384 (finalState initial384 M)

private theorem map_fold {α β : Type} (f : α → β) (a : α) (g : α → Nat → α)
    (k : β → Nat → β) (n : Nat) (step_ok : ∀ x i, i < n → f (g x i) = k (f x) i) :
    f ((List.range n).foldl g a) = (List.range n).foldl k (f a) := by
  induction n with
  | zero => rfl
  | succ n ih =>
    simp only [List.range_succ, List.foldl_append, List.foldl_cons, List.foldl_nil]
    rw [step_ok _ n (by omega), ih (fun x i h => step_ok x i (by omega))]

private def machineRounds (H : Sha512.Words) (W : Array UInt64) : Sha512.Words :=
  (List.range 80).foldl (fun v t => machineStep v t W[t]!) H

theorem rounds_eq (P : ByteArray) (i : Nat) (hi : i < P.size / 128) (H : Sha512.Words) :
    view (machineRounds H (machineSchedule P i)) = rounds P i (view H) := by
  unfold machineRounds rounds
  apply map_fold
  intro v t ht
  rw [step_eq v t ht, schedule_eq P i hi t ht]

private def machineCombine (H v : Sha512.Words) : Sha512.Words :=
  ⟨v.a + H.a, v.b + H.b, v.c + H.c, v.d + H.d,
   v.e + H.e, v.f + H.f, v.g + H.g, v.h + H.h⟩

private theorem block_loop (P : ByteArray) (H : Sha512.Words) (i : Nat) :
    machineBlock P H i = machineCombine H (machineRounds H (machineSchedule P i)) := by
  change machineCombine H (forIn (m := Id) [0:80] H
    (fun t v => pure (.yield (machineStep v t (machineSchedule P i)[t]!)))) = _
  simp [machineRounds, Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size,
    List.range_eq_range']
  rfl

theorem compress_eq (P : ByteArray) (H : Sha512.Words) (i : Nat) (hi : i < P.size / 128) :
    view (machineBlock P H i) = compress P (view H) i := by
  rw [block_loop, compress, ← rounds_eq P i hi H]
  rfl

theorem hash_eq (H : Sha512.Words) (M : ByteArray) :
    view (Sha512.hash H M) = finalState (view H) M := by
  rw [hash_blocks, padded_eq]
  exact map_fold view H _ _ _ (compress_eq (padded M))

theorem sha512_eq (M : ByteArray) : Sha512.sha512 M = digest512 M := by
  unfold Sha512.sha512 digest512
  rw [output512_eq, hash_eq, initial512_eq]

theorem sha384_eq (M : ByteArray) : Sha512.sha384 M = digest384 M := by
  unfold Sha512.sha384 digest384
  rw [output384_eq, hash_eq, initial384_eq]

end SafeVote.Sig.Sha512Spec
