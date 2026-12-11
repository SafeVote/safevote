import SafeVote.Format2.Close
import SafeVote.Format2.LogRow

/-! # Signed zero reports (§§2.5, 5.2, 9.5, 12)

The caller supplies the authenticated definition's authorities, election code
and the exact raw prefix named by the report. A report makes no claim about
later rows. The surrounding log verifier checks inclusion and lifecycle order. -/

namespace SafeVote.Format2.ZeroReport
open Cbor Profile

structure Body where
  size : UInt64
  root : Digest
  signers : Close.Pairs UInt64 1

def Body.signatures (b : Body) : List (UInt64 × Bytes) :=
  b.signers.val.map fun (i,s) => (i,s.val)

def codec : Codec Body :=
  (Codec.record (.field .uint64 (.field (.bytes 32)
    (.field (.list (Close.pair .uint64) 1 headerLimit) .nil)))).iso
    (fun (n,r,s,()) => ⟨n,r,s⟩) (fun b => (b.size,b.root,b.signers,()))

def publicFields (b : Body) : List Value := [.uint b.size]

def statement (b : Body) : List Value := [.uint b.size, .bytes b.root.val]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array (b.signers.val.map (Close.pair .uint64).enc)]) :=
  rfl

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "zero-report", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.uint n] => n == b.size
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
  else if entry.rowType.val ≠ "zero-report" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !withinNodes raw 262144 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = false ∧ entry.rowType.val = "zero-report" ∧ entry.version = version ∧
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

def context : Bytes := "sv2/mldsa65-p384/zero-report".toUTF8

def signatureOK (key msg sig : Bytes) : Bool :=
  Sig.verify (.composite ElectionLock.algorithm) key msg sig context

private def signed (a : Authorities.Block) (msg : Bytes) (s : UInt64 × Bytes) : Bool :=
  match a.canvass[s.1.toNat]? with
  | none => false
  | some signer => signatureOK signer.key.pub msg s.2

/-- Even an unsupported version or a skippable flag cannot conceal a ballot. -/
private def problem (raw : Bytes) : Option String :=
  match LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw with
  | .error reason => some reason
  | .ok e => if e.rowType.val = "ballot-header" then some "report.zero" else none

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest)
    (prior : List Bytes) (entry : LogEntry) (raw : Bytes) where
  body : Body
  validated : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  position : body.size.toNat = prior.length
  rooted : body.root.val = Log.mth prior
  clear : ∀ r ∈ prior, ∃ e, LogEntry.decode ⟨16, Log.maxEntryBytes⟩ r = .ok e ∧
    e.rowType.val ≠ "ballot-header"
  enough : a.canvassThreshold.toNat ≤ body.signatures.length
  distinct : (body.signatures.map Prod.fst).Pairwise (· < ·)
  verified : ∀ s ∈ body.signatures, ∃ signer, a.canvass[s.1.toNat]? = some signer ∧
    signatureOK signer.key.pub (signingInput version code body) s.2 = true

def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (prior : List Bytes) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code prior entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    match clear : prior.findSome? problem with
    | some reason => throw reason
    | none =>
      if position : b.size.toNat = prior.length ∧ b.root.val = Log.mth prior then
        if enough : a.canvassThreshold.toNat ≤ b.signatures.length then
          if distinct : Close.increasing (b.signatures.map Prod.fst) = true then
            if ok : b.signatures.all (signed a (signingInput version code b)) = true then
              return ⟨b, valid, bound, position.1, position.2, by
                intro r mem
                have good := List.findSome?_eq_none_iff.mp clear r mem
                unfold problem at good
                split at good
                · cases good
                · rename_i e decoded
                  exact ⟨e, (LogEntry.decodeRow_ok decoded).1, by simpa using good⟩,
                enough, Close.increasing_ok distinct, by
                  intro s mem
                  have good := List.all_eq_true.mp ok s mem
                  unfold signed at good
                  split at good
                  · cases good
                  · exact ⟨_, by assumption, good⟩⟩
        throw "row.signature"
      throw "report.zero"

def verify (a : Authorities.Block) (version : UInt64) (code : Digest)
    (prior : List Bytes) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code prior entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code prior entry raw

end SafeVote.Format2.ZeroReport
