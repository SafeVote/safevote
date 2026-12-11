import SafeVote.Format2.BallotHeader
import SafeVote.Profile.Int4096
import SafeVote.Profile.PublicProof

/-! # Integer guardian proof (§§3.3, 9.2)

One challenge covers the complete ordered coefficient list. The ceremony reader
supplies the authenticated definition context, guardian count, threshold and row
index, and checks the row order and signature separately. Transport key bytes
are fixed-width and transcript-bound here. This does not validate an HPKE key. -/

namespace SafeVote.Format2.GuardianProof
open Profile Cbor

def fields (hd : Digest) (index : UInt64) (commitments : List Bytes) (transport : Bytes)
    (rebuilt : List Bytes) : Value :=
  .array [.bytes hd.val, .uint index, .array (commitments.map Value.bytes),
    .bytes transport, .array (rebuilt.map Value.bytes)]

def input (hd : Digest) (index : UInt64) (commitments : List Bytes) (transport : Bytes)
    (rebuilt : List Bytes) : Bytes :=
  "sv2/guardian".toUTF8.push 0 ++ Cbor.encode (fields hd index commitments transport rebuilt)

/-- Transcript equality before hashing pins every public field and each
    reconstructed commitment, independently of collision resistance. -/
theorem input_fixes {hd hd' : Digest} {i j : UInt64} {cs ds us vs : List Bytes} {t t' : Bytes}
    (size : (Cbor.encode (fields hd i cs t us)).size < 2^64)
    (same : input hd i cs t us = input hd' j ds t' vs) :
    hd = hd' ∧ i = j ∧ cs = ds ∧ t = t' ∧ us = vs := by
  unfold input at same
  have eq := Cbor.encode_injective size ((ByteArray.append_right_inj _).mp same)
  simp only [fields, Value.array.injEq, List.cons.injEq, Value.bytes.injEq,
    Value.uint.injEq, List.map_inj_right (fun _ _ h => Value.bytes.inj h), and_true] at eq
  exact ⟨Subtype.ext eq.1, eq.2⟩

/-- Only the public response and challenge enter the joint power selector. -/
def reconstruct (c : Nat) (commitment response : Bytes) : Bytes :=
  point (Profile.PublicProof.product g (num commitment) ⟨c, num response⟩)

theorem reconstruct_eq (c : Nat) (commitment response : Bytes) :
    reconstruct c commitment response =
      point (mul (power g (num response)) (power (num commitment) c)) := rfl

def rebuild (cs : List Bytes) (c : Bytes) (vs : List Bytes) : List Bytes :=
  cs.zipWith (reconstruct (num c)) vs

def validScalar (x : Bytes) : Bool := x.size == 32 && num x < q

structure Checked (hd : Digest) (n k index : UInt64) (cs : List Bytes)
    (transport c : Bytes) (vs : List Bytes) : Type where
  threshold : 2 ≤ k ∧ k ≤ n
  guardian : 1 ≤ index ∧ index ≤ n
  width : transport.size = 1665
  count : cs.length = k.toNat ∧ vs.length = k.toNat
  elements : ∀ x ∈ cs, x.size = 512 ∧ member (num x) = true
  challenge : c.size = 32 ∧ num c < q
  responses : ∀ v ∈ vs, v.size = 32 ∧ num v < q
  equation : num c = int4096.challenge (input hd index cs transport (rebuild cs c vs))

/-- Check cardinalities before any modular arithmetic. Coefficient commitments
    may be identity elements. The joint key is checked by ceremony replay. -/
def verify (hd : Digest) (n k index : UInt64) (cs : List Bytes) (transport c : Bytes)
    (vs : List Bytes) : Check (Checked hd n k index cs transport c vs) := do
  if threshold : 2 ≤ k ∧ k ≤ n then
    if guardian : 1 ≤ index ∧ index ≤ n then
      if width : transport.size = 1665 then
        if count : cs.length = k.toNat ∧ vs.length = k.toNat then
          if scalars : validScalar c && vs.all validScalar then
            if elements : cs.all (fun x =>
                x.size == 512 && Profile.PublicProof.publicMember (num x)) then
              if eq : num c = int4096.challenge (input hd index cs transport (rebuild cs c vs)) then
                return ⟨threshold, guardian, width, count, by simpa [Profile.PublicProof.publicMember] using elements,
                  by simpa [validScalar] using (Bool.and_eq_true _ _).mp scalars |>.1,
                  by simpa [validScalar] using (Bool.and_eq_true _ _).mp scalars |>.2, eq⟩
              else throw "proof.guardian"
            else throw "suite.element"
          else throw "suite.element"
        else throw "proof.guardian"
      else throw "encoding.shape"
    else throw "ceremony.incomplete"
  else throw "definition.invalid"

variable {hd : Digest} {n k i : UInt64} {cs vs : List Bytes} {t c : Bytes}

/-- No truncation by zip. A successful transcript checks exactly k equations
    under the same SHA-256 challenge reduced modulo q. -/
theorem Checked.accepted (ok : Checked hd n k i cs t c vs) :
    (rebuild cs c vs).length = k.toNat ∧
    num c = num (sha (input hd i cs t (cs.zipWith (fun x v =>
      point (mul (power g (num v)) (power (num x) (num c)))) vs))) % q :=
  ⟨by simp [rebuild, ok.count.1, ok.count.2], ok.equation⟩

/-- Special soundness, one coefficient at a time. Two valid replies to
    distinct challenges with the same reconstructed commitments exhibit a
    discrete log for every coefficient commitment. This is a two-transcript
    statement, not an extractor from a single Fiat–Shamir transcript. -/
theorem Checked.special_soundness (a : Checked hd n k i cs t c vs)
    {hd' : Digest} {i' : UInt64} {t' c' : Bytes} {ws : List Bytes}
    (b : Checked hd' n k i' cs t' c' ws) (different : num c ≠ num c')
    (same : rebuild cs c vs = rebuild cs c' ws) (j : Nat) (hj : j < cs.length) :
    ∃ w, num cs[j] = power g w := by
  have hv : j < vs.length := by rw [a.count.2, ← a.count.1]; exact hj
  have hw : j < ws.length := by rw [b.count.2, ← b.count.1]; exact hj
  have eq := congrArg (fun xs => xs[j]?) same
  simp only [rebuild, List.getElem?_zipWith, List.getElem?_eq_getElem hj,
    List.getElem?_eq_getElem hv, List.getElem?_eq_getElem hw, Option.some.injEq] at eq
  exact int4096_laws.schnorr_sound
    (x := num cs[j]) (s := ⟨num c, num vs[j]⟩) (s' := ⟨num c', num ws[j]⟩)
    (a.elements _ (List.getElem_mem hj)).2
    (Suite.validResponse_iff.mpr ⟨a.challenge.2, (a.responses _ (List.getElem_mem hv)).2⟩)
    (Suite.validResponse_iff.mpr ⟨b.challenge.2, (b.responses _ (List.getElem_mem hw)).2⟩)
    different eq

end SafeVote.Format2.GuardianProof
