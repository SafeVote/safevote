import SafeVote.Format2.Close
import SafeVote.Format2.ReadyBase

/-! # One signed guardian readiness statement (§§2.4–2.6, 5.2, 9.5)

The caller supplies the election code, authorities and share keys from the
same authenticated ceremony. A row uses the guardian's row key and proves
the equation for the share key at that same one-based index. Log inclusion
and counting distinct ready guardians are separate checks. -/

namespace SafeVote.Format2.ReadinessRow
open Cbor Profile

abbrev Field := Close.Field

structure Body where
  index : UInt64
  factor : Field
  c : Field
  v : Field
  signature : Field

def codec : Codec Body :=
  let field : Codec Field := .bytesUpTo headerLimit
  (Codec.record (.field .uint64 (.field field
    (.field (Close.pair field) (.field field .nil))))).iso
    (fun (i,f,(c,v),s,()) => ⟨i,f,c,v,s⟩)
    (fun b => (b.index,b.factor,(b.c,b.v),b.signature,()))

def publicFields (b : Body) : List Value := [.uint b.index]

def statement (b : Body) : List Value :=
  [.uint b.index, .bytes b.factor.val, .array [.bytes b.c.val, .bytes b.v.val]]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.bytes b.signature.val]) := rfl

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "readiness", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.uint n] => n == b.index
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

def bind (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = true then .error "encoding.shape"
  else if entry.rowType.val ≠ "readiness" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !withinNodes raw 7 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = false ∧ entry.rowType.val = "readiness" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version code b) ∧ entry.publicFields = publicFields b := by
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

def context : Bytes := "sv2/mldsa65-p384/readiness".toUTF8

def signatureOK (key msg sig : Bytes) : Bool :=
  Sig.verify (.composite ElectionLock.algorithm) key msg sig context

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest)
    (keys : ElectionContext.Keys) (entry : LogEntry) (raw : Bytes) where
  body : Body
  guardian : Authorities.Guardian
  validated : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  count : keys.count.toNat = a.guardians.length
  positive : 0 < body.index
  declared : a.guardians[body.index.toNat - 1]? = some guardian
  position : guardian.index = body.index
  signed : signatureOK guardian.key.pub (signingInput version code body) body.signature.val = true
  proof : ReadyBase.Checked code keys body.index body.factor.val body.c.val body.v.val

private def verifyUsing (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (keys : ElectionContext.Keys)
    (checkProof : (b : Body) → Check (ReadyBase.Checked code keys b.index b.factor.val b.c.val b.v.val))
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code keys entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    if count : keys.count.toNat = a.guardians.length then
      if positive : 0 < b.index then
        match declared : a.guardians[b.index.toNat - 1]? with
        | none => throw "row.signature"
        | some guardian =>
          if position : guardian.index = b.index then
            if signed : signatureOK guardian.key.pub (signingInput version code b) b.signature.val = true then
              let proof ← checkProof b
              return ⟨b, guardian, valid, bound, count, positive, declared, position, signed, proof⟩
          throw "row.signature"
      throw "row.signature"
    throw "ceremony.incomplete"

/-- Multiple rows can share a base only with evidence of its derivation
    under this election code. -/
def verifyAt (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (keys : ElectionContext.Keys)
    (base : Nat) (derived : ReadyBase.derive code = .ok base)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code keys entry raw) :=
  verifyUsing a valid version code keys (fun b =>
    ReadyBase.verifyAt code keys b.index b.factor.val b.c.val b.v.val base derived) entry raw

def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (keys : ElectionContext.Keys)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code keys entry raw) :=
  verifyUsing a valid version code keys (fun b =>
    ReadyBase.verify code keys b.index b.factor.val b.c.val b.v.val) entry raw

def verify (a : Authorities.Block) (version : UInt64) (code : Digest)
    (keys : ElectionContext.Keys) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code keys entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code keys entry raw

/-- The public guardian index selects both the row signer and the share
    used in the proof. The signed message commits to that index and proof. -/
theorem Checked.authenticated {a : Authorities.Block} {version : UInt64} {code : Digest}
    {keys : ElectionContext.Keys} {entry : LogEntry} {raw : Bytes}
    (r : Checked a version code keys entry raw) :
    let i := r.guardian.index
    let msg := signingInput version code r.body
    entry.publicFields = [.uint i] ∧ entry.id.val = sha msg ∧
    a.guardians[i.toNat - 1]? = some r.guardian ∧
    keys.shareBytes[i.toNat - 1]? = some r.proof.proof.key ∧
    Sig.verify (.composite ElectionLock.algorithm) r.guardian.key.pub msg r.body.signature.val
      context = true := by
  obtain ⟨_, _, _, _, _, id, projected⟩ := bind_ok r.bound
  dsimp only
  rw [r.position]
  exact ⟨projected, id, r.declared, r.proof.proof.selected, r.signed⟩

end SafeVote.Format2.ReadinessRow
