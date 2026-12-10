import SafeVote.Profile.Group
import SafeVote.Profile.Suite.Threshold
import SafeVote.Profile.Suite.Contest

/-! # The fixed 4096-bit group as a suite

`int4096` is the suite of this profile: arithmetic modulo the 4096-bit `p`,
exponents modulo the 256-bit prime `q`, elements encoded in 512 bytes,
exponents in 32 bytes, and a challenge that is a SHA-256 digest reduced
modulo `q`. Its fields are the executable definitions of
`Profile/Crypto.lean`. Nothing is redefined, so the verifier runs the code it
ran before.

`int4096_laws` proves that this suite satisfies `Suite.Laws`. Every theorem
stated for a suite therefore holds for the fixed group. The proof uses what
`Profile/Parameters.lean` and `Profile/Group.lean` prove and no assumption:
`q` is prime by a Pratt certificate, the `q`-th power of `g` is one, and `p`
fits 512 bytes. `p` is not proven prime and no law needs it.

The bounds that belong to this group and not to the interface stay here and
in `Profile/Parameters.lean`: `q_fits`, `q_large` and `p_fits`. -/

namespace SafeVote.Profile

/-! ## Membership in the fixed group -/

theorem member_one : member 1 = true :=
  member_iff.mpr ⟨Nat.one_pos, one_lt_p, one_power q⟩

/-- A product of members is a member. -/
theorem member_mul {a b : Nat} (ha : member a = true) (hb : member b = true) :
    member (mul a b) = true := by
  have h := mul_order (member_iff.mp ha).2.2 (member_iff.mp hb).2.2
  exact member_iff.mpr ⟨pos_of_order h, mul_lt a b, h⟩

/-- A power of a member is a member. -/
theorem member_power {a : Nat} (ha : member a = true) (x : Nat) : member (power a x) = true := by
  have h := power_order_closed (member_iff.mp ha).2.2 x
  exact member_iff.mpr ⟨pos_of_order h, power_lt a x, h⟩

/-- `q` fits the 32 bytes of `scalar`. -/
theorem q_le_scalar : q ≤ 256 ^ 32 := by
  rw [q_value]
  decide

/-! ## The suite -/

/-- The fixed group of this profile as a suite. The inverse of the generator
    is `g ^ (q - 1)`, which is what `bitOK` multiplies by. A challenge is the
    SHA-256 digest of the hashed bytes, read as a number and reduced modulo
    `q`. The domain prefix of a proof is part of the hashed bytes. -/
@[reducible] def int4096 : Suite Nat where
  q := q
  one := 1
  g := g
  gInv := power g (q - 1)
  mul := mul
  power := power
  member := member
  eltBytes := 512
  encode := point
  scalarBytes := 32
  challenge := fun m => num (sha m) % q

/-- The fixed group satisfies the laws of a suite. No assumption about `p`,
    `q` or `g` is used. -/
theorem int4096_laws : int4096.Laws where
  one_lt_q := one_lt_q
  inverse := q_inverse
  q_fits := q_le_scalar
  member_one := member_one
  member_g := g_member
  member_gInv := member_power g_member (q - 1)
  member_mul := member_mul
  member_power := member_power
  mul_assoc := fun {a b c} _ _ _ => mul_assoc a b c
  mul_comm := fun {a b} _ _ => mul_comm a b
  mul_one := fun ha => mul_one (member_iff.mp ha).2.1
  power_zero := fun {a} _ => power_zero a
  power_succ := fun {a} _ x => (power_succ a x).symm
  order := fun ha => (member_iff.mp ha).2.2
  g_ne_one := g_ne_one
  gInv_mul := g_inverse
  encode_size := point_size
  encode_injective := fun ha hb h =>
    point_injective (member_iff.mp ha).2.1 (member_iff.mp hb).2.1 h
  challenge_lt := fun _ => Nat.mod_lt _ q_pos

/-! ## The executable definitions are the definitions of the suite

Each line below holds by unfolding. Together they say that a statement about
`int4096` in the words of a suite is the same statement in the words of
`Profile/Crypto.lean`. -/

theorem int4096_times (x y : Cipher) : int4096.times x y = x.times y := rfl

theorem int4096_validCipher (ct : Cipher) : int4096.validCipher ct = ct.valid := rfl

theorem int4096_validResponse (s : Response) : int4096.validResponse s = s.valid := rfl

theorem int4096_cipherBytes (ct : Cipher) : int4096.cipherBytes ct = ct.bytes := rfl

theorem int4096_commitments (left right publicLeft publicRight : Nat) (s : Response) :
    int4096.commitments left right publicLeft publicRight s =
      commitments left right publicLeft publicRight s := rfl

/-- The challenge of the selection proof of this profile is the challenge of
    the suite on the bytes that `domain` hashes. -/
theorem int4096_domain (label : String) (payload : Bytes) :
    num (domain label payload) % q =
      int4096.challenge (("SafeVote/remote-1/" ++ label).toUTF8.push 0 ++ payload) := rfl

end SafeVote.Profile
