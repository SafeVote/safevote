import SafeVote.Format2.BallotContext
import SafeVote.Format2.Credential
import SafeVote.Cbor.Nodes
import SafeVote.Sig

/-! # Draft election lock (§§2.4, 3.2, 5.2 and 7.1)

The verifier supplies the expected election code independently of the log.
The authenticated definition provides the official record keys. The history
contains the digests and ceremony result to recompute H_K. This check does
not validate the ceremony or establish the position or uniqueness of the
lock in a witnessed log. -/

namespace SafeVote.Format2.ElectionLock
open Cbor Profile

structure Keys where
  issuer : Bytes
  reviewer : Bytes

structure Evidence where
  entry : LogEntry
  body : Bytes

abbrev Signature := { b : Bytes // b.size ≤ headerLimit }

structure Body where
  definitionDigest : Digest
  rollHeadDigest : Digest
  electionCode : Digest
  issuerSig : Signature
  reviewerSig : Signature

private def pair : Codec (Signature × Signature × Unit) :=
  .record (.field (.bytesUpTo headerLimit) (.field (.bytesUpTo headerLimit) .nil))

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field (.bytes 32) (.field (.bytes 32)
    (.field pair .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1.1, t.2.2.2.1.2.1⟩)
    (fun b => (b.definitionDigest, b.rollHeadDigest, b.electionCode,
      (b.issuerSig, b.reviewerSig, ()), ()))

def statement (b : Body) : List Value :=
  [.bytes b.definitionDigest.val, .bytes b.rollHeadDigest.val, .bytes b.electionCode.val]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array [.bytes b.issuerSig.val, .bytes b.reviewerSig.val]]) :=
  rfl

/-- The lock is the last row whose signing input uses H_D, even though
    the signed statement itself contains H_K. -/
def signingInput (version : UInt64) (hd : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes hd.val, .text "lock", .uint version, .array (statement b)])

def publicFields (b : Body) : List Value := [.bytes b.electionCode.val]

private def projection (b : Body) : List Value → Bool
  | [.bytes code] => code == b.electionCode.val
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
def bind (version : UInt64) (hd : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "lock" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw 7 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version hd b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {hd : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version hd entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "lock" ∧ entry.version = version ∧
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

def slhKey (key : Bytes) := key.extract 2049 2097

/-- Compare each like component independently. Row keys have no SLH part. -/
def apart (record other : Bytes) : Bool :=
  Credential.separate record other &&
    (other.size == 2049 || slhKey record != slhKey other)

def Keys.separate (k : Keys) : Bool :=
  k.issuer.size == 2097 && k.reviewer.size == 2097 && apart k.issuer k.reviewer

/-- The caller supplies every other authority key, excluding the two
    designated record-key slots in the authenticated definition. -/
def Keys.disjoint (k : Keys) (others : List Bytes) : Bool :=
  k.separate && others.all fun a => apart k.issuer a && apart k.reviewer a

theorem apart_ok {record other : Bytes} (ok : apart record other = true) :
    Credential.mlKey record ≠ Credential.mlKey other ∧
    Credential.ecKey record ≠ Credential.ecKey other ∧
    (other.size = 2097 → slhKey record ≠ slhKey other) := by
  simp only [apart, Credential.separate, Bool.and_eq_true, Bool.or_eq_true, bne_iff_ne,
    beq_iff_eq] at ok
  exact ⟨ok.1.1.2, ok.1.2, fun size => ok.2.resolve_left (by omega)⟩

theorem Keys.disjoint_ok {k : Keys} {others : List Bytes} (h : k.disjoint others = true) :
    k.separate = true ∧ ∀ a ∈ others, apart k.issuer a = true ∧ apart k.reviewer a = true := by
  simpa only [disjoint, Bool.and_eq_true, List.all_eq_true] using h

def context : Bytes := "sv2/mldsa65-p384-slh192s/lock".toUTF8
def slhContext : Bytes := "mldsa65-p384-slh192s".toUTF8
abbrev algorithm := Sig.Composite.MLDSA65_ECDSA_P384_SHA512

def signatureOK (key message signature : Bytes) : Bool :=
  Sig.verify (.compositeSlhDsa algorithm Sig.SlhDsa.sha2_192s slhContext)
    key message signature context

/-- Each of the three established verifiers must accept its own slice of
    the key and signature on the same RFC 10073 message representative. -/
def AllParts (key msg sig : Bytes) : Prop :=
  key.size = 2097 ∧ sig.size = 19629 ∧
  ∀ part ∈ Sig.slices [Sig.Composite.mldsa algorithm, Sig.Composite.trad algorithm,
      Sig.slhDsa Sig.SlhDsa.sha2_192s slhContext] key sig,
    part.1.verify part.2.1 (Sig.Composite.representative algorithm msg context) part.2.2 = true

theorem signatureOK_parts {key msg sig : Bytes} (ok : signatureOK key msg sig = true) :
    AllParts key msg sig := by
  unfold signatureOK at ok
  obtain ⟨width, length⟩ := Sig.size_of_compositeSlhDsa ok
  exact ⟨width, length, fun _ member => Sig.parts_of_compositeSlhDsa ok member⟩

structure Checked (version : UInt64) (history : BallotContext.History) (expected : Digest)
    (keys : Keys) (e : Evidence) where
  body : Body
  bound : bind version (ElectionContext.definition history.definitionDigest) e.entry e.body = .ok body
  definition : body.definitionDigest = history.definitionDigest
  roll : body.rollHeadDigest = history.rollHeadDigest
  code : body.electionCode = history.code
  pinned : body.electionCode = expected
  separate : keys.separate = true
  issuer : signatureOK keys.issuer
    (signingInput version (ElectionContext.definition history.definitionDigest) body)
    body.issuerSig.val = true
  reviewer : signatureOK keys.reviewer
    (signingInput version (ElectionContext.definition history.definitionDigest) body)
    body.reviewerSig.val = true

/-- Authenticate a lock against an already recomputed suite context. The
    caller supplies H_D, both digests, the context's H_K and the externally
    expected H_K. Full history verification derives those values itself. -/
structure Pinned (version : UInt64) (hd pin rollHead code expected : Digest)
    (keys : Keys) (e : Evidence) where
  body : Body
  bound : bind version hd e.entry e.body = .ok body
  definition : body.definitionDigest = pin
  roll : body.rollHeadDigest = rollHead
  codeMatch : body.electionCode = code
  pinned : body.electionCode = expected
  separate : keys.separate = true
  issuer : signatureOK keys.issuer (signingInput version hd body) body.issuerSig.val = true
  reviewer : signatureOK keys.reviewer (signingInput version hd body) body.reviewerSig.val = true

def verifyPinned (version : UInt64) (hd pin rollHead code expected : Digest)
    (keys : Keys) (e : Evidence) : Check (Pinned version hd pin rollHead code expected keys e) := do
  match bound : bind version hd e.entry e.body with
  | .error code => throw code
  | .ok b =>
    if frozen : b.definitionDigest = pin ∧
        b.rollHeadDigest = rollHead ∧ b.electionCode = expected ∧
        b.electionCode = code then
      if separate : keys.separate = true then
        let msg := signingInput version hd b
        if issuer : signatureOK keys.issuer msg b.issuerSig.val = true then
          if reviewer : signatureOK keys.reviewer msg b.reviewerSig.val = true then
            return ⟨b, bound, frozen.1, frozen.2.1, frozen.2.2.2, frozen.2.2.1,
              separate, issuer, reviewer⟩
          else throw "lock.signature"
        else throw "lock.signature"
      else throw "definition.invalid"
    else throw "lock.code"

variable {version : UInt64} {history : BallotContext.History} {expected : Digest}
  {keys : Keys} {e : Evidence}

def verify (version : UInt64) (history : BallotContext.History) (expected : Digest)
    (keys : Keys) (e : Evidence) : Check (Checked version history expected keys e) := do
  let v ← verifyPinned version (ElectionContext.definition history.definitionDigest)
    history.definitionDigest history.rollHeadDigest history.code expected keys e
  return ⟨v.body,v.bound,v.definition,v.roll,v.codeMatch,v.pinned,v.separate,v.issuer,v.reviewer⟩

theorem Checked.distinct (c : Checked version history expected keys e) :
    Credential.mlKey keys.issuer ≠ Credential.mlKey keys.reviewer ∧
    Credential.ecKey keys.issuer ≠ Credential.ecKey keys.reviewer ∧
    slhKey keys.issuer ≠ slhKey keys.reviewer := by
  have separate := c.separate
  simp only [Keys.separate, Bool.and_eq_true, beq_iff_eq] at separate
  obtain ⟨ml, ec, slh⟩ := apart_ok separate.2
  exact ⟨ml, ec, slh separate.1.2⟩

theorem Checked.signatures (c : Checked version history expected keys e) :
    let msg := signingInput version (ElectionContext.definition history.definitionDigest) c.body
    e.entry.id.val = sha msg ∧ AllParts keys.issuer msg c.body.issuerSig.val ∧
      AllParts keys.reviewer msg c.body.reviewerSig.val :=
  ⟨(bind_ok c.bound).2.2.2.2.2.1, signatureOK_parts c.issuer, signatureOK_parts c.reviewer⟩

theorem Checked.election (c : Checked version history expected keys e) :
    history.code = expected ∧ e.entry.publicFields = [.bytes expected.val] := by
  have projected := (bind_ok c.bound).2.2.2.2.2.2
  rw [publicFields, c.pinned] at projected
  exact ⟨c.code.symm.trans c.pinned, projected⟩

end SafeVote.Format2.ElectionLock
