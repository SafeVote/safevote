import SafeVote.Profile.Scalar256

/-! # Group power with a private exponent

The native and portable builds evaluate these definitions. The Wasm draft
linker binds both calls to HACL* adapters. Each base and scalar is borrowed.
The separate calls preserve the exponent bytes at the link boundary. -/

namespace SafeVote.Profile.Scalar256

@[noinline] def power (base : @& Nat) (x : @& Scalar256) : Nat :=
  Profile.power base x.val

theorem power_eq (base : Nat) (x : Scalar256) :
    power base x = Profile.power base x.val := rfl

/-- Only the product of the two factors is released in a ciphertext.
    The browser keeps both factors in fixed-width storage until reduction. -/
@[noinline] def powerProduct (a : @& Nat) (x : @& Scalar256)
    (b : @& Nat) (y : @& Scalar256) : Nat :=
  Profile.mul (power a x) (power b y)

theorem powerProduct_eq (a : Nat) (x : Scalar256) (b : Nat) (y : Scalar256) :
    powerProduct a x b y = Profile.mul (Profile.power a x.val) (Profile.power b y.val) := rfl

end SafeVote.Profile.Scalar256
