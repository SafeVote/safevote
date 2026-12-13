import SafeVote.Format2.LogRow
import SafeVote.Profile.PublicProof
import SafeVote.Format2.Authorities

/-! # Signed guardian final rows (§§2.4–2.6, 3.2, 5.2 and 9.2)

Check one final row at its expected one-based index. The caller authenticates
the definition, derives the guardian record and integer-suite keys from the
ordered commits and shares, and checks that each guardian appears once.
A valid signature attests to the guardian's private share checks. Those
checks are not observable by a public verifier. -/

namespace SafeVote.Format2.CeremonyFinal
open Cbor Profile

structure Evidence where
  entry : LogEntry
  body : Bytes

abbrev Field := { b : Bytes // b.size ≤ headerLimit }

structure Body where
  index : UInt64
  guardianRecord : Digest
  shareKey : Field
  jointKey : Field
  signature : Field

def codec : Codec Body :=
  let bytes := Codec.bytesUpTo headerLimit
  (Codec.record (.field .uint64 (.field (.bytes 32) (.field bytes
    (.field bytes (.field bytes .nil)))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1⟩)
    (fun b => (b.index, b.guardianRecord, b.shareKey, b.jointKey, b.signature, ()))

def statement (b : Body) : List Value :=
  [.uint b.index, .bytes b.guardianRecord.val, .bytes b.shareKey.val, .bytes b.jointKey.val]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.bytes b.signature.val]) := rfl

def signingInput (version : UInt64) (hd : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes hd.val, .text "ceremony-final", .uint version, .array (statement b)])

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

/-- One five-field array, a digest of the entire signed body and a statement
    id under H_D. Check every entry field before signature verification. -/
def bind (version : UInt64) (hd : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "ceremony-final" ∨ entry.version ≠ version then .error (entry.ceremonySlotError version)
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw 6 1 0 then .error "encoding.shape"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version hd b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {hd : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version hd entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "ceremony-final" ∧ entry.version = version ∧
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

def context : Bytes := "sv2/mldsa65-p384-slh192s/ceremony-final".toUTF8

def signatureOK (key msg sig : Bytes) : Bool :=
  Sig.verify (.compositeSlhDsa ElectionLock.algorithm Sig.SlhDsa.sha2_192s ElectionLock.slhContext)
    key msg sig context

structure Checked (version : UInt64) (definitionDigest : Digest) (authorities : Authorities.Block)
    (expectedIndex : UInt64) (guardianRecord : Digest) (keys : ElectionContext.Keys)
    (e : Evidence) where
  body : Body
  guardian : Authorities.Guardian
  validated : Authorities.validate authorities = .ok ()
  bound : bind version (ElectionContext.definition definitionDigest) e.entry e.body = .ok body
  count : keys.count.toNat = authorities.guardians.length
  positive : 0 < expectedIndex
  declared : authorities.guardians[expectedIndex.toNat - 1]? = some guardian
  position : guardian.index = expectedIndex
  index : body.index = expectedIndex
  record : body.guardianRecord = guardianRecord
  share : keys.shareBytes[expectedIndex.toNat - 1]? = some body.shareKey.val
  joint : body.jointKey.val = keys.jointBytes
  signed : signatureOK guardian.recordKey.pub
    (signingInput version (ElectionContext.definition definitionDigest) body) body.signature.val = true

private def element (key : Bytes) : Bool := key.size == 512 && Profile.PublicProof.publicMember (num key)

/-- The signed statement agrees with the caller's ordered public share keys,
joint key and guardian record under the supplied definition context. -/
structure Pinned (version : UInt64) (hd : Digest) (a : Authorities.Block) (index : UInt64)
    (record : Digest) (joint : Bytes) (shares : List Bytes) (e : Evidence) where
  body : Body
  guardian : Authorities.Guardian
  validated : Authorities.validate a = .ok ()
  bound : bind version hd e.entry e.body = .ok body
  count : shares.length = a.guardians.length
  positive : 0 < index
  declared : a.guardians[index.toNat - 1]? = some guardian
  position : guardian.index = index
  indexEq : body.index = index
  recordEq : body.guardianRecord = record
  share : shares[index.toNat - 1]? = some body.shareKey.val
  jointEq : body.jointKey.val = joint
  signed : signatureOK guardian.recordKey.pub (signingInput version hd body) body.signature.val = true

def checkExpected (version : UInt64) (hd : Digest) (a : Authorities.Block)
    (valid : Authorities.validate a = .ok ()) (index : UInt64) (record : Digest)
    (joint : Bytes) (shares : List Bytes) (isElement : Bytes → Bool) (e : Evidence) :
    Check (Pinned version hd a index record joint shares e) := do
  match bound : bind version hd e.entry e.body with
  | .error code => throw code
  | .ok b =>
    if order : shares.length = a.guardians.length ∧ 0 < index ∧ b.index = index then
      match found : a.guardians[index.toNat - 1]? with
      | none => throw "ceremony.incomplete"
      | some g =>
        if frozen : g.index = index ∧ b.guardianRecord = record ∧
            shares[index.toNat - 1]? = some b.shareKey.val ∧ b.jointKey.val = joint then
          if signed : signatureOK g.recordKey.pub (signingInput version hd b) b.signature.val = true then
            return ⟨b,g,valid,bound,order.1,order.2.1,found,frozen.1,order.2.2,
              frozen.2.1,frozen.2.2.1,frozen.2.2.2,signed⟩
          else throw "ceremony.signature"
        else if isElement b.shareKey.val && isElement b.jointKey.val then throw "ceremony.incomplete"
        else throw "suite.element"
    else throw "ceremony.incomplete"

/-- The integer reader already holds validated keys from the ordered ceremony. -/
def verifyWith (version : UInt64) (definitionDigest : Digest) (authorities : Authorities.Block)
    (valid : Authorities.validate authorities = .ok ()) (expectedIndex : UInt64)
    (guardianRecord : Digest) (keys : ElectionContext.Keys) (e : Evidence) :
    Check (Checked version definitionDigest authorities expectedIndex guardianRecord keys e) := do
  let v ← checkExpected version (ElectionContext.definition definitionDigest) authorities valid
    expectedIndex guardianRecord keys.jointBytes keys.shareBytes element e
  return ⟨v.body,v.guardian,v.validated,v.bound,keys.length.symm.trans v.count,v.positive,
    v.declared,v.position,v.indexEq,v.recordEq,v.share,v.jointEq,v.signed⟩

def verify (version : UInt64) (definitionDigest : Digest) (authorities : Authorities.Block)
    (expectedIndex : UInt64) (guardianRecord : Digest) (keys : ElectionContext.Keys) (e : Evidence) :
    Check (Checked version definitionDigest authorities expectedIndex guardianRecord keys e) :=
  match valid : Authorities.validate authorities with
  | .error code => .error code
  | .ok _ => verifyWith version definitionDigest authorities valid expectedIndex guardianRecord keys e

variable {v i : UInt64} {d r : Digest} {a : Authorities.Block} {k : ElectionContext.Keys} {e : Evidence}

theorem Checked.projected (c : Checked v d a i r k e) : e.entry.publicFields = [.uint i] := by
  rw [(bind_ok c.bound).2.2.2.2.2.2, publicFields, c.index]

theorem Checked.elements (c : Checked v d a i r k e) :
    (c.body.shareKey.val.size = 512 ∧ member (num c.body.shareKey.val) = true) ∧
    c.body.jointKey.val.size = 512 ∧ member (num c.body.jointKey.val) = true ∧
      num c.body.jointKey.val ≠ 1 := by
  rw [c.joint]
  exact ⟨k.valid _ (List.mem_of_getElem? c.share), k.width, k.member, k.nontrivial⟩

/-- Acceptance requires the three registered signature components over the
    same row-id preimage, with the final-row label and the record-key context. -/
theorem Checked.signatures (c : Checked v d a i r k e) :
    let msg := signingInput v (ElectionContext.definition d) c.body
    let key := c.guardian.recordKey.pub
    let sig := c.body.signature.val
    e.entry.id.val = sha msg ∧ key.size = 2097 ∧ sig.size = 19629 ∧
      ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
          Sig.Composite.trad ElectionLock.algorithm,
          Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key sig,
        part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm msg context)
          part.2.2 = true := by
  have ok := c.signed
  unfold signatureOK at ok
  obtain ⟨width, length⟩ := Sig.size_of_compositeSlhDsa ok
  exact ⟨(bind_ok c.bound).2.2.2.2.2.1, width, length,
    fun _ member => Sig.parts_of_compositeSlhDsa ok member⟩

end SafeVote.Format2.CeremonyFinal
