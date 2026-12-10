import SafeVote.Format2.Authorities

/-! # Single-member canvass decisions (§§2.4–5, 5.2, 8.2, 12)

A decision uses exactly one declared canvass row key. Its zero-based key index
and signature are together in the last field, outside the signed statement.
The caller checks the target against the admitted log, establishes ordering
relative to the closes, and determines the last decision for each target. -/

namespace SafeVote.Format2.Decision
open Cbor Profile

structure Body where
  handle : Digest
  tracker : Option Digest
  status : Token
  reason : Token
  member : UInt64
  signature : { b : Bytes // b.size ≤ headerLimit }

private def memberSig := Codec.record (.field .uint64 (.field (.bytesUpTo headerLimit) .nil))

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field (.option (.bytes 32)) (.field .token
    (.field .token (.field memberSig .nil)))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1.1, t.2.2.2.2.1.2.1⟩)
    (fun b => (b.handle, b.tracker, b.status, b.reason, (b.member, b.signature, ()), ()))

def publicFields (b : Body) : List Value :=
  [.bytes b.handle.val, (Codec.option (.bytes 32)).enc b.tracker, .text b.status.val]

def statement (b : Body) := publicFields b ++ [.text b.reason.val]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array [.uint b.member, .bytes b.signature.val]]) := rfl

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "decision", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.bytes handle, tracker, .text status] =>
    match (Codec.option (.bytes 32)).dec tracker with
    | .error _ => false
    | .ok target => handle == b.handle.val && target == b.tracker && status == b.status.val
  | _ => false

private theorem projection_ok {b : Body} {fields : List Value} (ok : projection b fields = true) :
    fields = publicFields b := by
  unfold projection at ok
  split at ok
  · split at ok
    · cases ok
    · rename_i decoded
      simp only [Bool.and_eq_true, beq_iff_eq] at ok
      rw [ok.1.1, ← (Codec.option (.bytes 32)).enc_dec _ _ decoded, ok.1.2, ok.2]
      rfl
  · cases ok

def reasons : List String :=
  ["reason.eligible", "reason.ineligible", "reason.affidavit", "reason.credential",
   "reason.late", "reason.duplicate", "reason.other-channel", "reason.superseded",
   "reason.withdrawn"]

def statuses : List String := ["accepted", "rejected", "cured", "not-counted"]

/-- This is the target *class* check. Existence and ownership depend on the log. -/
def Target (b : Body) : Prop :=
  if b.tracker.isSome then b.status.val ∈ ["accepted", "rejected", "cured"]
  else b.status.val ∈ ["accepted", "not-counted"]

instance (b : Body) : Decidable (Target b) := by unfold Target; split <;> infer_instance

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Nine CBOR nodes suffice even with a tracker and the nested member signature. -/
def bind (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "decision" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw 9 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if b.status.val ∉ statuses ∨ b.reason.val ∉ reasons then .error "encoding.shape"
      else if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "decision" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version code b) ∧ entry.publicFields = publicFields b ∧
    b.status.val ∈ statuses ∧ b.reason.val ∈ reasons := by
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
  rename_i registered
  split at ok
  · cases ok
  rename_i id
  split at ok
  · rename_i projected
    cases ok
    simp at critical kind digest id registered
    exact ⟨critical, kind.1, kind.2, codec.encode_of_decode decoded, digest, id,
      projection_ok projected, registered⟩
  · cases ok

def context := "sv2/mldsa65-p384/decision".toUTF8

def signatureOK (key message signature : Bytes) : Bool :=
  Sig.verify (.composite Sig.Composite.MLDSA65_ECDSA_P384_SHA512) key message signature context

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) where
  body : Body
  signer : Authorities.Signer
  valid : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  selected : a.canvass[body.member.toNat]? = some signer
  signed : signatureOK signer.key.pub (signingInput version code body) body.signature.val = true
  target : Target body

/-- Reuse validation of the whole authority block when scanning several decisions. -/
def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    match selected : a.canvass[b.member.toNat]? with
    | none => throw "decision.signature"
    | some signer =>
      if signed : signatureOK signer.key.pub (signingInput version code b) b.signature.val = true then
        if target : Target b then return ⟨b,signer,valid,bound,selected,signed,target⟩
        else throw "decision.target"
      else throw "decision.signature"

def verify (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code entry raw

end SafeVote.Format2.Decision
