import SafeVote.Format2.OpenAdmission
import SafeVote.Format2.ClockCommand
import SafeVote.Format2.CompleteDraft

/-! Local drafting for a manual open-count test election. The authority to
    prepare comes from the witnessed account. A signature returns to the same
    admission check used when replaying that account's public history. -/
namespace SafeVote.Format2.OpenDraft
open Profile

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential : Bytes}

private def supported (v : OpenAdmission.Checked pin code x) : Check Unit := do
  let e := v.definition.election
  let [c] := e.contests | throw "class.unsupported"
  require ((← ClockCommand.manualValue v.definition.value) && e.policy.acceptance == .auto &&
    e.policy.allowed.map Subtype.val == ["voter-hybrid"] &&
    c.mixGroup?.isSome && c.kind == "measure" && c.variation == "plurality" &&
    c.shape.columns == 2 && c.shape.votesAllowed == 1 && c.shape.bound == 1 && c.shape.textCiphertexts == 0 &&
    c.canonical.map Subtype.val == ["yes","no"] && c.labels.all (·.kind == "choice"))
    "class.unsupported"

structure Authorized (v : OpenAdmission.Checked pin code x) (handle : Digest)
    (credential : Bytes) where
  profile : supported v = .ok ()
  old : AuthenticatedDraft.AccountAt v.verified.scan.final
  found : v.verified.scan.final[handle.val]? = some old
  named : old.registration.leaf.handle = handle
  key : Credential
  active : Credential.read old.config.policy.allowed old.config.policy.authorities
    old.current.id credential = .ok key
  revision : UInt64
  consecutive : revision.toNat = old.admission.ballots + 1
  next : Admission.State
  admitted : Admission.step old.config.replacement old.admission (.ballot revision) = .ok next

def authorize (v : OpenAdmission.Checked pin code x) (handle : Digest) (credential : Bytes) :
    Check (Authorized v handle credential) := do
  match profile : supported v with
  | .error e => throw e
  | .ok () =>
    match found : v.verified.scan.final[handle.val]? with
    | none => throw "ballot.handle"
    | some old =>
      if named : old.registration.leaf.handle = handle then
        match active : Credential.read old.config.policy.allowed old.config.policy.authorities
            old.current.id credential with
        | .error e => throw e
        | .ok key =>
          if bounded : old.admission.ballots + 1 < 2^64 then
            let revision := (old.admission.ballots + 1).toUInt64
            have consecutive : revision.toNat = old.admission.ballots + 1 :=
              UInt64.toNat_ofNat'.trans (Nat.mod_eq_of_lt bounded)
            match admitted : Admission.step old.config.replacement old.admission (.ballot revision) with
            | .error e => throw e
            | .ok next => return ⟨profile,old,found,named,key,active,revision,consecutive,next,admitted⟩
          else throw "ballot.revision"
      else throw "ballot.handle"

variable {v : OpenAdmission.Checked pin code x}

def Authorized.snapshot (a : Authorized v handle credential) : DraftBallot.Snapshot :=
  LockedLog.earlierSnapshot a.old.config a.old.registration.leaf a.old.current.id a.revision

def prepare (a : Authorized v handle credential) (seed : Nonce.Seed) (marks : List (List Nat)) :
    Check (DraftBallot.Reviewed a.snapshot Audit.work) :=
  DraftBallot.prepare a.snapshot Audit.work seed marks

variable {cfg : LockedLog.Config} {styles : List Definition.Style} {s : DraftBallot.Snapshot}

def Admissible (table : Audit.Accounts cfg styles) (d : DraftBallot.Reviewed s Audit.work)
    (credential : Bytes) (h : BallotHeader) : Prop :=
  Nonempty (Audit.Updated table h.handle
    (Audit.Ballot Audit.work (CompleteDraft.row d h) (CompleteDraft.item d credential h) h))

attribute [local irreducible] Admissible in
structure Candidate (table : Audit.Accounts cfg styles) (d : DraftBallot.Reviewed s Audit.work)
    (credential signature : Bytes) where
  header : BallotHeader
  attached : DraftBallot.withSignature d signature = .ok header
  admissible : Admissible table d credential header

variable {table : Audit.Accounts cfg styles} {d : DraftBallot.Reviewed s Audit.work}
  {signature : Bytes}

def Candidate.entry (p : Candidate table d credential signature) : LogEntry :=
  CompleteDraft.row d p.header

def Candidate.body (p : Candidate table d credential signature) : LockedLog.Earlier :=
  CompleteDraft.item d credential p.header

def finish (a : Authorized v handle credential) (d : DraftBallot.Reviewed a.snapshot Audit.work)
    (signature : Bytes) : Check (Candidate v.verified.scan.final d credential signature) := do
  match attached : DraftBallot.withSignature d signature with
  | .error e => throw e
  | .ok h =>
    let entry := CompleteDraft.row d h
    let body := CompleteDraft.item d credential h
    match bound : BallotHeader.bind a.old.config.version a.old.config.history.code entry body.header with
    | .error e => throw e
    | .ok decoded =>
      have eq : h = decoded := by
        have size := (DraftBallot.withSignature_ok attached).1
        unfold headerLimit at size
        exact BallotHeader.codec.encode_injective (by omega) (BallotHeader.bind_ok bound).2.2.2.2.1
      let checked ← Audit.ballot v.verified.scan.final Audit.work entry body h
        (bound.trans (congrArg Except.ok eq.symm))
      return ⟨h,attached,⟨checked⟩⟩

end SafeVote.Format2.OpenDraft
