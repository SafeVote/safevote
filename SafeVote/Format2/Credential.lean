import SafeVote.Format2.BallotHeader
import SafeVote.Sig.Ecdsa

/-! # Draft hybrid voter credentials (§§5.1–5.3)

The caller supplies the credential id from the authenticated roll or current
amendment, the election's allowed types and the complete authority key list.
The reader checks the pinned canonical body and separation of signing keys.
A ballot still needs both signatures and a separate eligibility decision. -/

namespace SafeVote.Format2
open Cbor Profile

structure Credential where
  ctype : Token
  pub : { b : Bytes // b.size = 2049 }

namespace Credential

/-- Hybrid credentials have a third field, the empty optional array. -/
def codec : Codec Credential :=
  (Codec.record (.field .token (.field (.bytes 2049) (.field (.record .nil) .nil)))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun c => (c.ctype, c.pub, (), ()))

theorem fields (c : Credential) :
    codec.enc c = .array [.text c.ctype.val, .bytes c.pub.val, .array []] := rfl

/-- Parse the full schema first so a platform credential, whose key has
    another size and whose relying-party digest is present, cannot be
    interpreted as either supported hybrid type. -/
private abbrev Wire := Token × { b : Bytes // b.size ≤ headerLimit } × Option Digest × Unit

private def wire : Codec Wire :=
  .record (.field .token (.field (.bytesUpTo headerLimit) (.field (.option (.bytes 32)) .nil)))

private theorem wire_encoding (kind : Token) (key : { b : Bytes // b.size ≤ headerLimit })
    (h : key.val.size = 2049) :
    wire.encode (kind, key, none, ()) = codec.encode ⟨kind, ⟨key.val, h⟩⟩ :=
  congrArg Cbor.encode (show wire.enc (kind, key, none, ()) =
    codec.enc ⟨kind, ⟨key.val, h⟩⟩ from rfl)

def mlKey (key : Bytes) := key.extract 0 1952

/-- For a record key the trailing 48-byte SLH-DSA key is a separate part. -/
def ecKey (key : Bytes) := key.extract 1952 2049

def validPoint (key : Bytes) : Bool :=
  let curve := Sig.Ecdsa.P384
  match curve.decodePoint (ecKey key) with
  | none => false
  | some p => curve.validPublicKey p

/-- Compare like components, including those of three-part record keys.
    A malformed authority width cannot silently bypass the comparison. -/
def separate (voter authority : Bytes) : Bool :=
  (authority.size == 2049 || authority.size == 2097) &&
    mlKey voter != mlKey authority && ecKey voter != ecKey authority

def Authorized (allowed : List Token) (authorities : List Bytes) (c : Credential) : Prop :=
  c.ctype ∈ allowed ∧ (c.ctype.val = "voter-hybrid-prf" ∨ c.ctype.val = "voter-hybrid") ∧
    validPoint c.pub.val = true ∧ ∀ a ∈ authorities,
      (a.size = 2049 ∨ a.size = 2097) ∧ mlKey c.pub.val ≠ mlKey a ∧ ecKey c.pub.val ≠ ecKey a

private def refusal : Refusal → String
  | .wrongLength | .wrongType | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- No default credential type. The digest is checked against the original
    bytes before decoding. A platform assertion needs a separate verifier. -/
def read (allowed : List Token) (authorities : List Bytes) (expected : Digest)
    (raw : Bytes) : Check Credential :=
  if raw.size > headerLimit then .error "row.oversize"
  else if sha raw ≠ expected.val then .error "row.body-digest"
  else match wire.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok (kind, key, rp, ()) =>
      if kind ∉ allowed then .error "credential.type"
      else if kind.val = "webauthn-es256" then .error "class.unsupported"
      else if kind.val = "voter-hybrid-prf" ∨ kind.val = "voter-hybrid" then
        if h : key.val.size = 2049 then
          if rp.isSome then .error "encoding.shape"
          else if validPoint key.val && authorities.all (separate key.val) then
            .ok ⟨kind, ⟨key.val, h⟩⟩
          else .error "credential.type"
        else .error "encoding.shape"
      else .error "credential.type"

theorem read_ok {allowed : List Token} {authorities : List Bytes} {expected : Digest}
    {raw : Bytes} {c : Credential} (ok : read allowed authorities expected raw = .ok c) :
    sha raw = expected.val ∧ raw = codec.encode c ∧ Authorized allowed authorities c := by
  unfold read at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i pinned
  split at ok
  · cases ok
  rename_i kind key rp decoded
  split at ok
  · cases ok
  rename_i admitted
  split at ok
  · cases ok
  split at ok
  · rename_i hybrid
    split at ok
    · split at ok
      · cases ok
      rename_i absent
      split at ok
      · rename_i valid
        cases ok
        cases rp with
        | some => cases absent rfl
        | none =>
          simp only [Decidable.not_not] at pinned admitted
          refine ⟨pinned, (wire.encode_of_decode decoded).trans (wire_encoding _ _ _),
            admitted, hybrid, ?_⟩
          simpa only [separate, Bool.and_eq_true, Bool.or_eq_true, List.all_eq_true,
            beq_iff_eq, bne_iff_ne, and_assoc] using valid
      · cases ok
    · cases ok
  · cases ok

/-- Even across different policy inputs, two accepted credentials pinned
    to one id agree or their exact body bytes exhibit a SHA-256 collision. -/
theorem read_unique {allowed allowed' : List Token} {authorities authorities' : List Bytes}
    {expected : Digest} {a b : Bytes} {x y : Credential}
    (first : read allowed authorities expected a = .ok x)
    (second : read allowed' authorities' expected b = .ok y) :
    x = y ∨ Log.Collide a b := by
  obtain ⟨ha, ea, _⟩ := read_ok first
  obtain ⟨hb, eb, _⟩ := read_ok second
  by_cases same : a = b
  · have size : a.size ≤ headerLimit := by
      unfold read at first
      split at first
      · cases first
      · exact Nat.le_of_not_gt ‹¬ a.size > headerLimit›
    rw [ea] at size
    exact .inl (codec.encode_injective (Nat.lt_of_le_of_lt size (by decide))
      (ea.symm.trans (same.trans eb)))
  · exact .inr ⟨same, ha.trans hb.symm⟩

end Credential
end SafeVote.Format2
