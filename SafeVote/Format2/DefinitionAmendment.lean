import SafeVote.Format2.Close

/-! # A signed definition amendment (§§2.4–6, 3.2, 4.9 and 5.2)

The caller supplies H_K and the authorities from the locked definition.
Neither a replacement definition nor H_A may choose the signers or change
the signing context. The caller checks the row's place in the log, version
chain, permitted changes and exact effects against the two definitions. -/

namespace SafeVote.Format2.DefinitionAmendment
open Cbor Profile

structure Evidence where
  kind : Token
  citation : Text headerLimit
  digest : Option Digest

def Evidence.reference (e : Evidence) : String := e.citation.val

private def evidenceCodec : Codec Evidence :=
  (Codec.record (.field .token (.field (.text headerLimit)
    (.field (.option (.bytes 32)) .nil)))).iso
    (fun (kind,citation,digest,()) => ⟨kind,citation,digest⟩)
    (fun e => (e.kind,e.citation,e.digest,()))

private def effectCodec : Codec (Token × Token) :=
  (Codec.record (.field .token (.field .token .nil))).iso
    (fun (id,effect,()) => (id,effect)) (fun e => (e.1,e.2,()))

/-- At most one effect per contest in the previous definition. This is
    the local definition reader's 1,024-contest ceiling. -/
private def effectsCodec := Codec.list effectCodec 0 1024

structure Body where
  number : UInt64
  previous : Digest
  definitionDigest : Digest
  changes : { xs : List (Token × Token) // 0 ≤ xs.length ∧ xs.length ≤ 1024 }
  evidence : Option Evidence
  issuerSig : ElectionLock.Signature
  reviewerSig : ElectionLock.Signature

def Body.effects (b : Body) := b.changes.val

private def pair := Codec.record (.field (.bytesUpTo headerLimit)
  (.field (.bytesUpTo headerLimit) .nil))

def codec : Codec Body :=
  (Codec.record (.field .uint64 (.field (.bytes 32) (.field (.bytes 32)
    (.field effectsCodec (.field (.option evidenceCodec) (.field pair .nil))))))).iso
    (fun (n,p,d,x,e,(i,r,()),()) => ⟨n,p,d,x,e,i,r⟩)
    (fun b => (b.number,b.previous,b.definitionDigest,b.changes,b.evidence,
      (b.issuerSig,b.reviewerSig,()),()))

def publicFields (b : Body) : List Value := [.uint b.number, .bytes b.definitionDigest.val]

def statement (b : Body) : List Value :=
  [.uint b.number, .bytes b.previous.val, .bytes b.definitionDigest.val,
    effectsCodec.enc b.changes, (Codec.option evidenceCodec).enc b.evidence]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array [.bytes b.issuerSig.val, .bytes b.reviewerSig.val]]) :=
  rfl

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "definition-amend", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.uint n, .bytes d] => n == b.number && d == b.definitionDigest.val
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

def evidenceOK : Option Evidence → Bool
  | none => true
  | some e => ["court-order","statute","official-act","correction"].contains e.kind.val &&
    !e.reference.isEmpty

def effectsOK (b : Body) := b.effects.all (fun e => e.2.val == "count" || e.2.val == "void")

/-- Fourteen fixed nodes at most, including a citation with a document
    digest, plus three per contest. Check before allocating the CBOR tree. -/
def bind (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "definition-amend" ∨ entry.version ≠ version then
    .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !withinNodes raw (14 + 3 * 1024) 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if !effectsOK b then .error "amend.contests"
      else if !evidenceOK b.evidence then .error "encoding.shape"
      else if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

/-- Construct the proposed log entry from its signed body. Verification of its
    signatures and version link still requires the authenticated predecessor. -/
def entryFor (code : Digest) (raw : Bytes) : Check LogEntry := do
  require (raw.size ≤ headerLimit) "row.oversize"
  require (withinNodes raw (14 + 3 * 1024) 1 0) "limits.exceeded"
  let b ← (codec.decode ⟨16, headerLimit⟩ raw).mapError refusal
  let digest (m : Bytes) : Digest := ⟨sha m, Log.sha_size _⟩
  return ⟨.of "definition-amend", 1, true, digest (signingInput 1 code b),
    digest raw, publicFields b⟩

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "definition-amend" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version code b) ∧ entry.publicFields = publicFields b ∧
    effectsOK b = true ∧ evidenceOK b.evidence = true := by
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
  rename_i effects
  split at ok
  · cases ok
  rename_i evidence
  split at ok
  · cases ok
  rename_i id
  split at ok
  · rename_i projected
    cases ok
    simp at critical kind digest id effects evidence
    exact ⟨critical, kind.1, kind.2, codec.encode_of_decode decoded, digest, id,
      projection_ok projected, effects, evidence⟩
  · cases ok

def context : Bytes := "sv2/mldsa65-p384-slh192s/definition-amend".toUTF8

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) where
  body : Body
  valid : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  issuer : Close.recordSignature context a.recordKeys.issuer
    (signingInput version code body) body.issuerSig.val = true
  reviewer : Close.recordSignature context a.recordKeys.reviewer
    (signingInput version code body) body.reviewerSig.val = true

def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    let msg := signingInput version code b
    if issuer : Close.recordSignature context a.recordKeys.issuer msg b.issuerSig.val = true then
      if reviewer : Close.recordSignature context a.recordKeys.reviewer msg b.reviewerSig.val = true then
        return ⟨b,valid,bound,issuer,reviewer⟩
    throw "amend.signature"

def verify (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code entry raw

def AllParts (key msg sig : Bytes) : Prop :=
  key.size = 2097 ∧ sig.size = 19629 ∧
  ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
      Sig.Composite.trad ElectionLock.algorithm,
      Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key sig,
    part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm msg context)
      part.2.2 = true

private theorem allParts {key msg sig : Bytes} (ok : Close.recordSignature context key msg sig = true) :
    AllParts key msg sig := by
  unfold Close.recordSignature at ok
  obtain ⟨width, length⟩ := Sig.size_of_compositeSlhDsa ok
  exact ⟨width,length,fun _ inside => Sig.parts_of_compositeSlhDsa ok inside⟩

theorem Checked.signatures {a : Authorities.Block} {version : UInt64} {code : Digest}
    {entry : LogEntry} {raw : Bytes} (c : Checked a version code entry raw) :
    a.components.Nodup ∧
    AllParts a.recordKeys.issuer (signingInput version code c.body) c.body.issuerSig.val ∧
    AllParts a.recordKeys.reviewer (signingInput version code c.body) c.body.reviewerSig.val :=
  ⟨(Authorities.validate_ok c.valid).2.2.2.2, allParts c.issuer, allParts c.reviewer⟩

end SafeVote.Format2.DefinitionAmendment
