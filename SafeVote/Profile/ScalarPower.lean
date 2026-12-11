import SafeVote.Profile.Scalar256

/-! # Group power with a private exponent

The native and portable builds evaluate this definition. The Wasm draft
linker binds this one call to the HACL* adapter with two borrowed arguments.
Keep it out of line so the adapter receives the 32 bytes before decoding. -/

namespace SafeVote.Profile.Scalar256

@[noinline] def power (base : @& Nat) (x : @& Scalar256) : Nat :=
  Profile.power base x.val

theorem power_eq (base : Nat) (x : Scalar256) :
    power base x = Profile.power base x.val := rfl

end SafeVote.Profile.Scalar256
