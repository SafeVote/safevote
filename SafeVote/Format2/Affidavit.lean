import SafeVote.Format2.AdmissionReport

/-! An affidavit is a skippable, voter-signed commitment to private evidence
    (§§2.5, 5.3, 5.5). Verify the attachment against a witnessed prefix ending
    at this row. The ballot and the row must agree on the authorized credential.
    The office retains the evidence and any decision about the oath. -/

namespace SafeVote.Format2.Affidavit
open Cbor Profile

structure Body where
  handle : Digest
  tracker : Digest
  commitment : Digest
  time : UInt64
  signature : { b : Bytes // b.size ≤ headerLimit }

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field (.bytes 32) (.field (.bytes 32)
    (.field .uint64 (.field (.bytesUpTo headerLimit) .nil)))))).iso
    (fun (h,t,c,n,s,()) => ⟨h,t,c,n,s⟩)
    (fun b => (b.handle,b.tracker,b.commitment,b.time,b.signature,()))

def signingInput (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array [.bytes code.val, .text "affidavit-commit", .uint 1,
    .array [.bytes b.handle.val, .bytes b.tracker.val, .bytes b.commitment.val, .uint b.time]])

def verifySignature (code : Digest) (key : Credential) (b : Body) : Check Unit :=
  require (Sig.verify (.composite SignedBallot.algorithm) key.pub.val (signingInput code b)
    b.signature.val "sv2/mldsa65-p384/affidavit-commit".toUTF8) "row.signature"

/-- Check the attachment, signed statement ID and public handle/tracker projection. -/
def bind (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body := do
  require (!entry.critical && entry.version == 1 && entry.rowType.val == "affidavit-commit") "encoding.shape"
  require (raw.size ≤ headerLimit) "row.oversize"
  require (entry.bodyDigest.val == sha raw) "row.body-digest"
  require (withinNodes raw 6 1 0) "limits.exceeded"
  let b ← (codec.decode ⟨16,headerLimit⟩ raw).mapError fun e => match e with
    | .wrongLength | .wrongType | .outOfRange | .unknownValue => "encoding.shape"
    | other => other.code
  require (entry.id.val == sha (signingInput code b)) "row.id"
  let [.bytes h,.bytes t] := entry.publicFields | throw "row.public"
  require (h == b.handle.val && t == b.tracker.val) "row.public"
  return b

def verify {mode pin code x} (checked : AdmissionReport.Checked mode pin code x false)
    (raw credential : Bytes) : Check Body := do
  let some last := x.rules.entries.getLast? | throw "log.inclusion"
  let entry ← LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ last
  let b ← bind code entry raw
  let some receipt := checked.receipts.find? (fun r => r.tracker == b.tracker) | throw "log.inclusion"
  require (receipt.header.handle == b.handle) "ballot.handle"
  let some account := checked.final[b.handle.val]? | throw "ballot.handle"
  require (receipt.header.credentialId == account.current.id) "class.unsupported"
  let rules := checked.timeline.view.current.checked.election
  let key ← Credential.read rules.policy.allowed rules.authorities.authorities account.current.id credential
  verifySignature code key b
  return b

/-- A successful row was signed by the public key authorized for its voter's ballot
    and its witnessed position, under this election code and the affidavit label. -/
theorem verify_ok {mode pin code x} {checked : AdmissionReport.Checked mode pin code x false}
    {raw credential : Bytes} {b : Body} (ok : verify checked raw credential = .ok b) :
    ∃ receipt ∈ checked.receipts, receipt.tracker = b.tracker ∧ receipt.header.handle = b.handle ∧
      ∃ account, checked.final[b.handle.val]? = some account ∧
        receipt.header.credentialId = account.current.id ∧
        ∃ key, Credential.read checked.timeline.view.current.checked.election.policy.allowed
          checked.timeline.view.current.checked.election.authorities.authorities
          account.current.id credential = .ok key ∧
          Sig.verify (.composite SignedBallot.algorithm) key.pub.val (signingInput code b)
            b.signature.val "sv2/mldsa65-p384/affidavit-commit".toUTF8 = true := by
  unfold verify at ok
  split at ok <;> try cases ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨body, _, ok⟩ := Checked.bind_ok.mp ok
  split at ok <;> try cases ok
  next receipt found =>
    obtain ⟨_, matched, ok⟩ := Checked.bind_ok.mp ok
    split at ok <;> try cases ok
    next account listed =>
      obtain ⟨_, same, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨key, read, ok⟩ := Checked.bind_ok.mp ok
      obtain ⟨_, sig, value⟩ := Checked.bind_ok.mp ok
      have returned := Checked.pure_ok.mp value
      subst b
      exact ⟨receipt, List.mem_of_find?_eq_some found, eq_of_beq (List.find?_some (p := fun r : AmendedScan.Receipt => r.tracker == body.tracker) found),
        eq_of_beq (Checked.require_ok.mp matched), account, listed,
        eq_of_beq (Checked.require_ok.mp same), key, read, Checked.require_ok.mp sig⟩

def maxBytes := 12 + DefinitionWire.maxBytes + 2 * headerLimit

open PacketReader in
private def frames : Reader (Bytes × Bytes × Bytes) := do
  let history ← frame DefinitionWire.maxBytes
  let body ← frame headerLimit
  let credential ← frame headerLimit
  let state ← get
  unless state.pos == state.input.size do throw "invalid-wire"
  return (history,body,credential)

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  require (input.size ≤ maxBytes) "limits.exceeded"
  let ((history,raw,credential),_) ← frames.run {input, remaining := maxBytes}
  let evidence ← AdmissionWire.read history
  let checked ← AdmissionReport.verify (if mode == 0 then .test else .live) pin code evidence
  let b ← verify checked raw credential
  return (Lean.Json.mkObj [("tracker",Lean.toJson (Hash.Sha256.Hex.encode b.tracker.val)),
    ("commitment",Lean.toJson (Hash.Sha256.Hex.encode b.commitment.val)),
    ("time",Lean.toJson b.time)]).compress

end SafeVote.Format2.Affidavit
