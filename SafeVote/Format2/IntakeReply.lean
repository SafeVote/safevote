import SafeVote.Format2.DefinitionTimeline

/-! Signed off-log version-one intake replies (§§7.5 and 11.5). -/
namespace SafeVote.Format2.IntakeReply
open Profile Cbor

inductive Kind where
  | received | refusal

def Kind.token : Kind → String
  | .received => "received"
  | .refusal => "refusal"

/-- §12.1 verifier and intake refusal codes. Decision reasons have a separate registry. -/
def refusalCodes : List String := [
  "encoding.truncated", "encoding.reserved", "encoding.depth", "encoding.size",
  "encoding.major-type", "encoding.not-shortest", "encoding.indefinite", "encoding.trailing",
  "encoding.bad-utf8", "encoding.control-char", "encoding.token", "encoding.shape",
  "row.unknown-critical", "row.oversize", "row.missing", "row.body-digest",
  "row.id", "row.public", "row.duplicate", "row.signature",
  "suite.unknown", "suite.params", "suite.element", "definition.invalid",
  "definition.registry", "definition.history", "definition.preset", "limits.exceeded",
  "class.unsupported", "roll.order", "roll.root", "roll.range",
  "credential.type", "ceremony.signature", "ceremony.incomplete", "proof.guardian",
  "proof.ready", "lock.order", "lock.signature", "lock.code",
  "log.root", "log.inclusion", "log.consistency", "log.signature",
  "log.cosignature", "log.fingerprint", "report.zero", "close.order",
  "close.root", "close.quorum", "close.conflict", "amend.signature",
  "amend.credential", "amend.effect", "amend.chain", "amend.field",
  "amend.contests", "decision.signature", "decision.target", "ballot.handle",
  "ballot.state", "ballot.credential", "credential.webauthn", "ballot.signature",
  "ballot.style", "ballot.part", "ballot.column-count", "ballot.shape",
  "proof.selection", "proof.limit", "ballot.revision", "ballot.replacement",
  "tally.rows", "tally.group", "tally.quorum", "proof.share",
  "tally.combine", "tally.range", "tally.unit", "tally.input",
  "tally.mixers", "proof.shuffle", "tally.opened", "tally.audit-id",
  "tally.totals", "tally.cross-check", "export.signature", "export.mismatch",
  "intake.not-open", "intake.closed"]

inductive Statement where
  | received (subject : Digest) (time deadline : UInt64)
  | refusal (subject : Digest) (code location : Token) (detail : Option (Text headerLimit)) (time : UInt64)

def Statement.kind : Statement → Kind
  | .received .. => .received
  | .refusal .. => .refusal

def Statement.subject : Statement → Digest
  | .received id .. | .refusal id .. => id

def Statement.fields : Statement → List Value
  | .received id time deadline => [.bytes id.val, .uint time, .uint deadline]
  | .refusal id code location detail time => [.bytes id.val, .text code.val, .text location.val,
      .array (detail.toList.map fun t => .text t.val), .uint time]

def Statement.message (s : Statement) (election : Digest) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode
    (.array [.bytes election.val, .text s.kind.token, .uint 1, .array s.fields])

def Kind.signatureContext (kind : Kind) : Bytes :=
  ("sv2/mldsa65-p384/" ++ kind.token).toUTF8

abbrev Signature := { bytes : Bytes // bytes.size ≤ headerLimit }

private def receivedCodec := Codec.record (.field (.bytes 32) (.field .uint64
  (.field .uint64 (.field (.bytesUpTo headerLimit) .nil))))

private def refusalCodec := Codec.record (.field (.bytes 32) (.field .token (.field .token
  (.field (.option (.text headerLimit)) (.field .uint64 (.field (.bytesUpTo headerLimit) .nil))))))

private def reason : Refusal → String
  | .wrongType | .wrongLength | .outOfRange => "encoding.shape"
  | e => e.code

def read (kind : Kind) (raw : Bytes) : Check (Statement × Signature) := do
  require (raw.size ≤ headerLimit) "row.oversize"
  let limits : Limits := ⟨16, headerLimit⟩
  match kind with
  | .received =>
    let (id,t,d,sig,()) ← (receivedCodec.decode limits raw).mapError reason
    return (.received id t d, sig)
  | .refusal =>
    let (id,code,location,detail,t,sig,()) ← (refusalCodec.decode limits raw).mapError reason
    require (refusalCodes.contains code.val) "encoding.shape"
    return (.refusal id code location detail t, sig)

/-- Only successful replay at the caller's two pins supplies this intake key. -/
structure Trust where
  private mk ::
  election : Digest
  key : Bytes

/-- An SVA1 replay already authenticated the lock, election code, and checkpoint.
    Reuse its intake key without replaying a definition-only history. -/
def trustAt {mode : Definition.Mode} {pin election : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {closed : Bool} (r : DefinitionTimeline.Result mode)
    (_ : DefinitionTimeline.verifyRows mode pin election x rows closed = .ok r) : Trust :=
  ⟨election, r.start.checked.election.authorities.intake.key.pub⟩

def trust (mode : Definition.Mode) (pin election : Digest) (history : DefinitionWire.Input) :
    Check Trust := do
  let r ← DefinitionTimeline.verify mode pin election history
  return ⟨election, r.start.checked.election.authorities.intake.key.pub⟩

/-- Successful verification carries the decoded statement and the exact signature
    under the intake key recovered at the two independently supplied pins. -/
structure Authenticated (t : Trust) (kind : Kind) (subject : Digest) (raw : Bytes) where
  statement : Statement
  signature : Signature
  decoded : read kind raw = .ok (statement, signature)
  bound : statement.subject = subject
  signed : Sig.verify (.composite ElectionLock.algorithm) t.key (statement.message t.election)
    signature.val kind.signatureContext = true

/-- Check the signature on an off-log reply with an explicitly supplied intake key.
    Callers authenticate that key and election separately. -/
def checkSignature (election : Digest) (key : Bytes) (kind : Kind) (s : Statement)
    (sig : Signature) : Check (PLift (Sig.verify (.composite ElectionLock.algorithm) key
      (s.message election) sig.val kind.signatureContext = true)) :=
  if signed : Sig.verify (.composite ElectionLock.algorithm) key (s.message election)
      sig.val kind.signatureContext = true then .ok ⟨signed⟩ else .error "row.signature"

/-- Factual correctness of a refusal and inclusion by a promised deadline
    require the submitted body and log evidence. -/
def Trust.verify (t : Trust) (kind : Kind) (subject : Digest) (raw : Bytes) :
    Check (Authenticated t kind subject raw) :=
  match dec : read kind raw with
  | .error why => .error why
  | .ok (s, sig) =>
    if bound : s.subject = subject then
      (checkSignature t.election t.key kind s sig).map fun signed =>
        ⟨s, sig, dec, bound, signed.down⟩
    else .error "row.id"

end SafeVote.Format2.IntakeReply
