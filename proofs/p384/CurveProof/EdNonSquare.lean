import CurveProof.EdField

/-! Two quadratic character facts used by the Ed25519 decoder and the
complete Edwards addition formula. Both residues use the runtime parameters. -/
namespace CurveProof.Ed
open SafeVote.Sig.Ed25519 (p d)

private theorem cast_powMod (b exponent : Nat) :
    ((Nat.powMod b exponent p : Nat) : F) = (b : F) ^ exponent := by
  rw [Nat.powMod_def, ZMod.natCast_mod, Nat.cast_pow]

private theorem euler_D : D ^ ((p - 1) / 2) = -1 := by
  have cert : Nat.powMod d ((p - 1) / 2) p = p - 1 := by decide +kernel
  have last : ((p - 1 : Nat) : F) = -1 := by
    rw [Nat.cast_sub (by decide : 1 ≤ p), ZMod.natCast_self, Nat.cast_one, zero_sub]
  calc
    D ^ ((p - 1) / 2) = _ := (cast_powMod d _).symm
    _ = _ := congrArg (fun v : Nat => (v : F)) cert
    _ = -1 := last

theorem D_nonsquare (x : F) : x ^ 2 ≠ D := by
  intro square
  have dx : D ≠ 0 := by decide +kernel
  have nx : x ≠ 0 := by
    rintro rfl
    simp at square
    exact dx square.symm
  have fermat := ZMod.pow_card_sub_one_eq_one nx
  have twice : 2 * ((p - 1) / 2) = p - 1 := by decide +kernel
  have impossible := euler_D
  rw [← square, ← pow_mul, twice, fermat] at impossible
  exact (by decide +kernel : (1 : F) ≠ -1) impossible

/-- The actual correction factor used by the second square-root branch of decode. -/
theorem correction_square : ((Nat.powMod 2 ((p - 1) / 4) p : Nat) : F) ^ 2 = -1 := by
  decide +kernel

theorem neg_one_square : ∃ i : F, i ^ 2 = -1 :=
  ⟨_, correction_square⟩

/-- Every encoded y-coordinate has a nonzero denominator when recovering x². -/
theorem decode_nonzero (y : F) : 1 + D * y ^ 2 ≠ 0 := by
  intro zero
  have nz : y ≠ 0 := by
    rintro rfl
    simp at zero
  obtain ⟨i, hi⟩ := neg_one_square
  apply D_nonsquare (i / y)
  rw [div_pow, div_eq_iff (pow_ne_zero _ nz), hi]
  exact (eq_neg_of_add_eq_zero_right zero).symm

end CurveProof.Ed
