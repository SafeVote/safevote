/-!
# Signature schemes with their context fixed

A `Scheme` is a verifier whose public keys all have one length and whose signatures all have
one length, with any context string already chosen. `Scheme.all` makes one scheme of several
that must all verify the same message: its key is the keys of the parts side by side, and its
signature their signatures side by side.
-/

namespace SafeVote.Sig

abbrev Bytes := ByteArray

/-- A signature scheme: a name, the exact sizes of a public key and of a signature in bytes,
    and the verifier. -/
structure Scheme where
  name : String
  keySize : Nat
  signatureSize : Nat
  verify : (key message signature : Bytes) → Bool

/-- The slice of a key and the slice of a signature that belong to each scheme of a list. The
    slices are consecutive and have the sizes the schemes fix. -/
def slices : List Scheme → (key signature : Bytes) → List (Scheme × Bytes × Bytes)
  | [], _, _ => []
  | part :: rest, key, signature =>
    (part, key.extract 0 part.keySize, signature.extract 0 part.signatureSize) ::
      slices rest (key.extract part.keySize key.size)
        (signature.extract part.signatureSize signature.size)

/-- The slices of a list with a first scheme: its own, then those of the rest. -/
theorem slices_cons (part : Scheme) (rest : List Scheme) (key signature : Bytes) :
    slices (part :: rest) key signature =
      (part, key.extract 0 part.keySize, signature.extract 0 part.signatureSize) ::
        slices rest (key.extract part.keySize key.size)
          (signature.extract part.signatureSize signature.size) := rfl

/-- The scheme made of several parts. It accepts only if there is at least one part, the key
    and the signature have exactly the sizes the parts add up to, and every part accepts the
    same message under its slice of the key and its slice of the signature. -/
def Scheme.all (parts : List Scheme) : Scheme where
  name := "+".intercalate (parts.map (·.name))
  keySize := (parts.map (·.keySize)).sum
  signatureSize := (parts.map (·.signatureSize)).sum
  verify key message signature :=
    !parts.isEmpty && key.size == (parts.map (·.keySize)).sum &&
    signature.size == (parts.map (·.signatureSize)).sum &&
    (slices parts key signature).all fun part => part.1.verify part.2.1 message part.2.2

/-- A scheme without parts accepts nothing. -/
theorem all_nil (key message signature : Bytes) :
    (Scheme.all []).verify key message signature = false := rfl

/-- What `Scheme.all` accepts has exactly the sizes it declares. -/
theorem size_of_all {parts : List Scheme} {key message signature : Bytes}
    (accepted : (Scheme.all parts).verify key message signature = true) :
    key.size = (Scheme.all parts).keySize ∧ signature.size = (Scheme.all parts).signatureSize := by
  simp only [Scheme.all, Bool.and_eq_true, beq_iff_eq] at accepted ⊢
  exact ⟨accepted.1.1.2, accepted.1.2⟩

/-- `Scheme.all` accepts only if every part accepts the message under its slices. -/
theorem part_of_all {parts : List Scheme} {key message signature : Bytes}
    (accepted : (Scheme.all parts).verify key message signature = true)
    {part : Scheme × Bytes × Bytes} (member : part ∈ slices parts key signature) :
    part.1.verify part.2.1 message part.2.2 = true := by
  simp only [Scheme.all, Bool.and_eq_true, List.all_eq_true] at accepted
  exact accepted.2 part member

/-- There is one slice for each part, in the order of the parts. -/
theorem slices_schemes (parts : List Scheme) (key signature : Bytes) :
    (slices parts key signature).map (·.1) = parts := by
  induction parts generalizing key signature with
  | nil => rfl
  | cons part rest ih => simp [slices, ih]

end SafeVote.Sig
