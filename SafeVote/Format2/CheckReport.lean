import SafeVote.Format2.Definition
import SafeVote.Format2.ElectionLock
import SafeVote.Format2.LogEntry

/-! Intake-signed checker reports (§§2.5, 3.2, 11.4). The caller supplies the
    pinned definition, election code and log. The intake attests that it received
    the report at the stated time. The allegation is the checker's statement. -/
namespace SafeVote.Format2.CheckReport
open Cbor Profile

structure Body where
  subject : Digest
  checkpoint : Option Digest
  outcome : Token
  time : UInt64
  signature : { b : Bytes // b.size ≤ headerLimit }

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field (.option (.bytes 32)) (.field .token
    (.field .uint64 (.field (.bytesUpTo headerLimit) .nil)))))).iso
    (fun (s,c,o,t,sig,()) => ⟨s,c,o,t,sig⟩)
    (fun b => (b.subject,b.checkpoint,b.outcome,b.time,b.signature,()))

def statement (b : Body) : List Value :=
  [.bytes b.subject.val, (Codec.option (.bytes 32)).enc b.checkpoint, .text b.outcome.val, .uint b.time]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.bytes b.signature.val]) := rfl

def message (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val,.text "check-report",.uint 1,.array (statement b)])

def context := "sv2/mldsa65-p384/check-report".toUTF8

def validOutcome (b : Body) : Bool :=
  match b.outcome.val with
  | "draft-mismatch" => b.checkpoint.isNone
  | "not-included" | "not-mine" => true
  | _ => false

private def publicOK (b : Body) : List Value → Bool
  | [.bytes s,.text o] => s == b.subject.val && o == b.outcome.val
  | _ => false

private theorem projection {b fs} (h : publicOK b fs = true) :
    fs = [.bytes b.subject.val,.text b.outcome.val] := by
  unfold publicOK at h
  split at h
  · simp only [Bool.and_eq_true, beq_iff_eq] at h
    rw [h.1, h.2]
  · cases h

structure Checked (key : Bytes) (code : Digest) (entries : List Bytes) (position : Nat)
    (raw : Bytes) where
  entry : LogEntry
  body : Body
  located : entries[position]? = some (LogEntry.codec.encode entry)
  canonical : raw = codec.encode body
  kind : entry.rowType.val = "check-report" ∧ entry.version = 1 ∧ entry.critical = false
  id : entry.id.val = sha (message code body)
  digest : entry.bodyDigest.val = sha raw
  publicFields : entry.publicFields = [.bytes body.subject.val,.text body.outcome.val]
  outcome : validOutcome body = true
  signed : Sig.verify (.composite ElectionLock.algorithm) key (message code body)
    body.signature.val context = true

private def ensure (p : Prop) [Decidable p] (why : String) : Check (PLift p) :=
  if h : p then .ok ⟨h⟩ else .error why

/-- Authenticate the report at this position under the supplied election's
intake key. The caller binds the authority roster to the election code. -/
def verifyWithAuthorities (a : Authorities.Block) (code : Digest)
    (entries : List Bytes) (position : Nat) (raw : Bytes) :
    Check (Checked a.intake.key.pub code entries position raw) := do
  match found : entries[position]? with
  | none => throw "row.missing"
  | some encoded =>
    match decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ encoded with
    | .error reason => throw reason
    | .ok e =>
      let ⟨kind⟩ ← ensure (e.rowType.val = "check-report" ∧ e.version = 1 ∧ e.critical = false) "encoding.shape"
      require (raw.size ≤ headerLimit) "row.oversize"
      let ⟨hashed⟩ ← ensure (e.bodyDigest.val = sha raw) "row.body-digest"
      require (withinNodes raw 8 1 0) "limits.exceeded"
      match bodyDecoded : codec.decode ⟨16,headerLimit⟩ raw with
      | .error err => throw err.code
      | .ok b =>
        let ⟨valid⟩ ← ensure (validOutcome b = true) "encoding.shape"
        let ⟨id⟩ ← ensure (e.id.val = sha (message code b)) "row.id"
        let ⟨view⟩ ← ensure (publicOK b e.publicFields = true) "row.public"
        let ⟨sig⟩ ← ensure (Sig.verify (.composite ElectionLock.algorithm)
          a.intake.key.pub (message code b) b.signature.val context = true) "row.signature"
        return ⟨e,b,found.trans (congrArg some (LogEntry.decode_ok decoded).1),
          codec.encode_of_decode bodyDecoded,kind,id,hashed,projection view,valid,sig⟩

def verifyAt (d : Definition.Checked caps mode pin definition) (code : Digest)
    (entries : List Bytes) (position : Nat) (raw : Bytes) :
    Check (Checked d.election.authorities.intake.key.pub code entries position raw) :=
  verifyWithAuthorities d.election.authorities code entries position raw

end SafeVote.Format2.CheckReport
