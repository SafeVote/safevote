import SafeVote.Format2.Nonce
import SafeVote.Format2.LogRow
import SafeVote.Format2.Authorities

/-! # Signed ceremony share (§§2.4–2.6, 3.2, 5.2, 9.2)

The ceremony reader supplies the next ordered pair and the authority block
from the authenticated definition. Only the digest of the private wrapped
share is public. The recipient checks the wrapping and polynomial evaluation. -/

namespace SafeVote.Format2.CeremonyShare
open Cbor Profile

structure Evidence where
  entry : LogEntry
  body : Bytes

abbrev Signature := { b : Bytes // b.size ≤ headerLimit }

structure Body where
  sender : UInt64
  recipient : UInt64
  wrappedDigest : Digest
  signature : Signature

def codec : Codec Body :=
  (Codec.record (.field .uint64 (.field .uint64 (.field (.bytes 32)
    (.field (.bytesUpTo headerLimit) .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1⟩)
    (fun b => (b.sender, b.recipient, b.wrappedDigest, b.signature, ()))

def publicFields (b : Body) : List Value := [.uint b.sender, .uint b.recipient]

def statement (b : Body) : List Value := publicFields b ++ [.bytes b.wrappedDigest.val]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.bytes b.signature.val]) := rfl

def signingInput (version : UInt64) (hd : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes hd.val, .text "ceremony-share", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.uint i, .uint j] => i == b.sender && j == b.recipient
  | _ => false

private theorem projection_ok {b : Body} {fields : List Value} (ok : projection b fields = true) :
    fields = publicFields b := by
  unfold projection at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1, ok.2]
    rfl
  · cases ok

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

def bind (version : UInt64) (hd : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "ceremony-share" ∨ entry.version ≠ version then .error (entry.ceremonySlotError version)
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw 5 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version hd b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {hd : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version hd entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "ceremony-share" ∧ entry.version = version ∧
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
    exact ⟨critical, kind.1, kind.2, codec.encode_of_decode decoded, digest, id, projection_ok projected⟩
  · cases ok

abbrev algorithm := Sig.Composite.MLDSA65_ECDSA_P384_SHA512
def context : Bytes := "sv2/mldsa65-p384/ceremony-share".toUTF8

structure Checked (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (expectedFrom expectedTo : UInt64) (e : Evidence) (suite := Nonce.Suite.int4096) where
  valid : Authorities.validate a = .ok ()
  body : Body
  bound : bind version (ElectionContext.definitionFor suite.spec definitionDigest) e.entry e.body = .ok body
  ordered : body.sender = expectedFrom ∧ body.recipient = expectedTo
  distinct : expectedFrom ≠ expectedTo
  positive : 0 < expectedFrom ∧ 0 < expectedTo
  sender : Authorities.Guardian
  recipient : Authorities.Guardian
  fromRoster : a.guardians[expectedFrom.toNat - 1]? = some sender
  toRoster : a.guardians[expectedTo.toNat - 1]? = some recipient
  indices : sender.index = expectedFrom ∧ recipient.index = expectedTo
  signed : Sig.verify (.composite algorithm) sender.key.pub
    (signingInput version (ElectionContext.definitionFor suite.spec definitionDigest) body) body.signature.val context = true

/-- Reuse the checked roster across the n(n−1) share rows. -/
def verifyWithSuite (suite : Nonce.Suite) (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (valid : Authorities.validate a = .ok ()) (expectedFrom expectedTo : UInt64) (e : Evidence) :
    Check (Checked version definitionDigest a expectedFrom expectedTo e suite) := do
  let hd := ElectionContext.definitionFor suite.spec definitionDigest
  match bound : bind version hd e.entry e.body with
  | .error reason => throw reason
  | .ok b =>
    if pair : b.sender = expectedFrom ∧ b.recipient = expectedTo ∧
        expectedFrom ≠ expectedTo ∧ 0 < expectedFrom ∧ 0 < expectedTo then
      match fromRoster : a.guardians[expectedFrom.toNat - 1]?,
          toRoster : a.guardians[expectedTo.toNat - 1]? with
      | some sender, some recipient =>
        if indices : sender.index = expectedFrom ∧ recipient.index = expectedTo then
          if signed : Sig.verify (.composite algorithm) sender.key.pub (signingInput version hd b)
              b.signature.val context then
            return ⟨valid, b, bound, ⟨pair.1, pair.2.1⟩, pair.2.2.1, pair.2.2.2, sender,
              recipient, fromRoster, toRoster, indices, signed⟩
          else throw "ceremony.signature"
        else throw "ceremony.incomplete"
      | _, _ => throw "ceremony.incomplete"
    else throw "ceremony.incomplete"

/-- The complete integer ceremony uses its authenticated pinned definition. -/
def verifyWith := verifyWithSuite .int4096

def verify (version : UInt64) (definitionDigest : Digest) (a : Authorities.Block)
    (expectedFrom expectedTo : UInt64) (e : Evidence) :
    Check (Checked version definitionDigest a expectedFrom expectedTo e) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok () => verifyWith version definitionDigest a valid expectedFrom expectedTo e

/-- The row names exactly the requested direction. The commitment to the
    private share is authenticated by the sender's declared row key. -/
theorem Checked.authenticated {suite : Nonce.Suite} {version i j : UInt64} {d : Digest} {a : Authorities.Block}
    {e : Evidence} (v : Checked version d a i j e suite) :
    let msg := signingInput version (ElectionContext.definitionFor suite.spec d) v.body
    e.entry.publicFields = [.uint i, .uint j] ∧ e.entry.id.val = sha msg ∧
    Sig.Composite.VerifyFixed algorithm [] v.sender.key.pub msg v.body.signature.val context = true := by
  have bound := (bind_ok v.bound).2.2.2.2.2
  refine ⟨?_, bound.1, v.signed⟩
  rw [bound.2, publicFields, v.ordered.1, v.ordered.2]

end SafeVote.Format2.CeremonyShare
