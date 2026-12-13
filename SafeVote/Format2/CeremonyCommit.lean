import SafeVote.Format2.LogRow
import SafeVote.Format2.Authorities
import SafeVote.Format2.GuardianProof

/-! # One signed integer-suite guardian commitment (§§2.4, 3.2, 5.2, 9.2)

The caller supplies the definition digest and authorities from the same
authenticated definition, and the guardian index expected at this log position.
This reader authenticates one row. It does not establish log completeness,
validate the HPKE transport key beyond length or check the subsequent shares. -/

namespace SafeVote.Format2.CeremonyCommit
open Profile Cbor

structure Evidence where
  entry : LogEntry
  body : Bytes

structure Body where
  index : UInt64
  commitments : List Bytes
  transportPub : { b : Bytes // b.size = 1665 }
  challenge : Bytes
  responses : List Bytes
  signature : Bytes

private def bytes : Codec Bytes where
  enc := .bytes
  dec
    | .bytes b => .ok b
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v _ h := by cases v <;> cases h; rfl

private def vector : Codec (List Bytes) where
  enc xs := .array (xs.map bytes.enc)
  dec
    | .array vs => (Codec.readAll bytes.dec vs #[]).map Array.toList
    | _ => .error .wrongType
  dec_enc xs := by simp [Codec.readAll_enc, Except.map]
  enc_dec v xs ok := by
    cases v with
    | array vs =>
      cases h : Codec.readAll bytes.dec vs #[] with
      | error => simp [h, Except.map] at ok
      | ok found =>
        obtain ⟨ys, hf, hm⟩ := Codec.enc_readAll bytes h
        simp only [h, Except.map, Except.ok.injEq] at ok
        subst xs
        simp only [hf, List.nil_append, hm]
    | _ => cases ok

def codec : Codec Body :=
  let proof := Codec.record (.field bytes (.field vector .nil))
  (Codec.record (.field .uint64 (.field vector (.field (.bytes 1665)
    (.field proof (.field bytes .nil)))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1.1, t.2.2.2.1.2.1, t.2.2.2.2.1⟩)
    (fun b => (b.index, b.commitments, b.transportPub, (b.challenge, b.responses, ()), b.signature, ()))

def statement (b : Body) : List Value :=
  [.uint b.index, .array (b.commitments.map Value.bytes), .bytes b.transportPub.val,
    .array [.bytes b.challenge, .array (b.responses.map Value.bytes)]]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.bytes b.signature]) := rfl

def signingInput (version : UInt64) (hd : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes hd.val, .text "ceremony-commit", .uint version, .array (statement b)])

def publicFields (b : Body) : List Value := [.uint b.index]

private def projection (b : Body) : List Value → Bool
  | [.uint i] => i == b.index
  | _ => false

private theorem projection_ok {b : Body} {fields : List Value} (ok : projection b fields = true) :
    fields = publicFields b := by
  unfold projection at ok
  split at ok
  · rw [beq_iff_eq.mp ok]
    rfl
  · cases ok

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Bind all entry fields and the canonical body before doing signature work. -/
def bind (version k : UInt64) (hd : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "ceremony-commit" ∨ entry.version ≠ version then .error (entry.ceremonySlotError version)
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw (8 + 2 * k.toNat) 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version hd b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version k : UInt64} {hd : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version k hd entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "ceremony-commit" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version hd b) ∧ entry.publicFields = publicFields b := by
  unfold bind at ok
  split at ok
  · cases ok
  rename_i critical
  split at ok
  · cases ok
  rename_i kind
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i digest
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i body decoded
  split at ok
  · cases ok
  rename_i id
  split at ok
  · rename_i projected
    cases ok
    simp at critical kind digest id
    exact ⟨critical, kind.1, kind.2, codec.encode_of_decode decoded, digest, id,
      projection_ok projected⟩
  · cases ok

def context : Bytes := "sv2/mldsa65-p384/ceremony-commit".toUTF8
abbrev algorithm := Sig.Composite.MLDSA65_ECDSA_P384_SHA512

def signatureOK (key message signature : Bytes) : Bool :=
  Sig.verify (.composite algorithm) key message signature context

attribute [local irreducible] ElectionContext.definition

structure Checked (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (expected : UInt64) (e : Evidence) where
  body : Body
  guardian : Authorities.Guardian
  valid : Authorities.validate a = .ok ()
  count : a.guardians.length.toUInt64.toNat = a.guardians.length
  selected : a.guardians[expected.toNat - 1]? = some guardian
  index : guardian.index = expected ∧ body.index = expected
  bound : bind version a.threshold (ElectionContext.definition definitionDigest)
    e.entry e.body = .ok body
  signed : signatureOK guardian.key.pub
    (signingInput version (ElectionContext.definition definitionDigest) body) body.signature = true
  proof : GuardianProof.Checked (ElectionContext.definition definitionDigest)
    a.guardians.length.toUInt64 a.threshold body.index body.commitments body.transportPub.val
    body.challenge body.responses

/-- Canonical row, projected guardian and signature under the suite's
    definition context. The suite-specific proof is verified separately. -/
structure Signed (version : UInt64) (hd : Digest) (a : Authorities.Block)
    (expected : UInt64) (e : Evidence) where
  body : Body
  guardian : Authorities.Guardian
  count : a.guardians.length.toUInt64.toNat = a.guardians.length
  selected : a.guardians[expected.toNat - 1]? = some guardian
  index : guardian.index = expected ∧ body.index = expected
  bound : bind version a.threshold hd e.entry e.body = .ok body
  signed : signatureOK guardian.key.pub (signingInput version hd body) body.signature = true

def authenticate (version : UInt64) (hd : Digest) (a : Authorities.Block)
    (_valid : Authorities.validate a = .ok ()) (expected : UInt64) (e : Evidence) :
    Check (Signed version hd a expected e) := do
  if count : a.guardians.length.toUInt64.toNat = a.guardians.length then
    match selected : a.guardians[expected.toNat - 1]? with
    | none => throw "ceremony.incomplete"
    | some guardian =>
      match bound : bind version a.threshold hd e.entry e.body with
      | .error reason => throw reason
      | .ok b =>
        if index : guardian.index = expected ∧ b.index = expected then
          require (!b.commitments.isEmpty && !b.responses.isEmpty) "encoding.shape"
          if signed : signatureOK guardian.key.pub (signingInput version hd b) b.signature = true then
            return ⟨b, guardian, count, selected, index, bound, signed⟩
          else throw "ceremony.signature"
        else throw "ceremony.incomplete"
  else throw "limits.exceeded"

/-- Reuse an already validated roster when scanning many integer-suite rows. -/
def verifyWith (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (valid : Authorities.validate a = .ok ()) (expected : UInt64) (e : Evidence) :
    Check (Checked version definitionDigest a expected e) := do
  let hd := ElectionContext.definition definitionDigest
  let row ← authenticate version hd a valid expected e
  let b := row.body
  let proof ← GuardianProof.verify hd a.guardians.length.toUInt64 a.threshold b.index
    b.commitments b.transportPub.val b.challenge b.responses
  return ⟨b,row.guardian,valid,row.count,row.selected,row.index,row.bound,row.signed,proof⟩

def verify (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (expected : UInt64) (e : Evidence) : Check (Checked version definitionDigest a expected e) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok () => verifyWith version definitionDigest a valid expected e


variable {version : UInt64} {definitionDigest : Digest} {a : Authorities.Block}
  {expected : UInt64} {e : Evidence}

/-- One declared row key authenticates the same commitment proof whose
    transcript was verified, under H_D and the expected guardian's index. -/
theorem Checked.authenticated (c : Checked version definitionDigest a expected e) :
    let hd := ElectionContext.definition definitionDigest
    let msg := signingInput version hd c.body
    e.entry.id.val = sha msg ∧ e.entry.publicFields = [.uint expected] ∧
    Sig.Composite.VerifyFixed algorithm [] c.guardian.key.pub msg c.body.signature context = true ∧
    num c.body.challenge = int4096.challenge (GuardianProof.input hd expected c.body.commitments
      c.body.transportPub.val (GuardianProof.rebuild c.body.commitments c.body.challenge c.body.responses)) := by
  have bound := (bind_ok c.bound).2.2.2.2.2
  refine ⟨bound.1, ?_, c.signed, ?_⟩
  · rw [bound.2, publicFields, c.index.2]
  · simpa only [c.index.2] using c.proof.equation

end SafeVote.Format2.CeremonyCommit
