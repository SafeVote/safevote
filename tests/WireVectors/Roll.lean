import WireVectors.Check
import SafeVote.Format2.Definition
import SafeVote.Format2.RollAmendment
import SafeVote.Format2.RollRange

/-! Chapter 5. Read the original public leaf and signature bytes from the
    amended-audit fixture. Its field order is fixed in generate-views.ts. -/
namespace WireVectors.Roll
open SafeVote SafeVote.Format2 SafeVote.Profile

private def get {α} : Check α → IO α
  | .ok value => pure value
  | .error e => throw (IO.userError s!"roll fixture: {e}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid fixture digest")

private def merkle (leaves : List Bytes) : Digest := ⟨Log.mth leaves, by
  rw [Log.mth]; apply Log.root_size; simp [Log.leafHash, Log.sha_size]⟩

private def rollAudit (f : Nat → Bytes) : IO Unit := do
  let last ← get (Format2.Roll.readLeaf (f 35))
  let east := {last with unitId := .of "annex"}
  let leaves := [f 4, f 33, east.encode]
  let original ← get (Format2.Roll.readHead [.of "ward"] (ContestProof.digest (f 3)) (f 3))
  let names : List Cbor.Token := [.of "ward", .of "empty", .of "annex"]
  let head := {original with
    root := merkle leaves
    ranges := [⟨.of "ward",0,2⟩, ⟨.of "empty",2,0⟩, ⟨.of "annex",2,1⟩]}
  let audit := fun (h : Format2.Roll.Head) (xs : List Bytes) =>
    Format2.Roll.audit names (ContestProof.digest h.encode) h.encode xs
  let _ ← WireVectors.accept "roll-audit.good" (audit head leaves)
  -- Recommit the mutated leaves so these exercise only the structural checks.
  let reversed := [f 33, f 4, east.encode]
  WireVectors.refuse "roll-audit.descending-handles" "roll.order"
    (audit {head with root := merkle reversed} reversed)
  WireVectors.refuse "roll-audit.wrong-root" "roll.root"
    (audit {head with root := ContestProof.digest .empty} leaves)
  let misplaced := [f 4, f 33, f 35]
  WireVectors.refuse "roll-audit.misplaced-unit" "roll.range"
    (audit {head with root := merkle misplaced} misplaced)
  -- The ward discloses its two leaves. One boundary hash commits to annex.
  let range := fun (borders : List Bytes) =>
    let packet := Cbor.encode (.array [.array [.bytes (f 4), .bytes (f 33)],
      .array (borders.map Cbor.Value.bytes)])
    Format2.Roll.UnitRange.verify names (ContestProof.digest head.encode) head.encode (.of "ward") packet
  let _ ← WireVectors.accept "roll-range.good" (range [Log.leafHash east.encode])
  WireVectors.refuse "roll-range.missing-border" "roll.root" (range [])

private def bounded (b : Bytes) : IO RollAmendment.Signature := do
  if h : b.size ≤ headerLimit then return ⟨b,h⟩
  throw (IO.userError "oversize fixture signature")

def runFile (path : System.FilePath) : IO Unit := do
  let lines ← IO.FS.lines path
  unless lines.size == 64 do throw (IO.userError "incomplete amended-audit fixture")
  let fields ← lines.mapM fun s => do
    let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "invalid fixture base64")
    pure b
  let f := fun i : Nat => fields[i]!
  rollAudit f
  let pin ← digest (f 1)
  let code ← digest (f 2)
  let definition ← get (Definition.read Definition.profileCaps .test pin (f 0))
  let election := definition.election
  let policy : SignedBallot.Policy := ⟨election.policy.allowed, election.authorities.authorities⟩
  let keyID := ContestProof.digest (f 5)
  let readKey := fun (p : SignedBallot.Policy) =>
    Credential.read p.allowed p.authorities keyID (f 5)
  let key ← WireVectors.accept "roll-credential.good" (readKey policy)
  WireVectors.refuse "roll-credential.disallowed-type" "credential.type"
    (readKey {policy with allowed := []})
  WireVectors.refuse "roll-credential.authority-key" "credential.type"
    (readKey {policy with authorities := key.pub.val :: policy.authorities})
  let entry ← get (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (f 20))
  let verify := fun (e : RollAmendment.Evidence) =>
    RollAmendment.verify 1 code election.authorities.rowKeys e
  let evidence : RollAmendment.Evidence := ⟨11, entry, f 29, f 5⟩
  let signed ← WireVectors.accept "roll-amendment.good" (verify evidence)
  -- Signatures are outside the statement, so a changed signature needs only
  -- a fresh body digest to reach the actual cryptographic verification.
  let replaceReviewer := fun (signature : RollAmendment.Signature) =>
    let raw := RollAmendment.codec.encode {signed.body with reviewerSig := signature}
    {evidence with body := raw, entry := {entry with bodyDigest := ContestProof.digest raw}}
  WireVectors.refuse "roll-amendment.issuer-alone" "amend.signature"
    (verify (replaceReviewer (← bounded .empty)))
  let other ← get ((RollAmendment.codec.decode ⟨16, headerLimit⟩ (f 61)).mapError (·.code))
  let two := signed.body.reviewerSig.val
  let swapped := two.extract 0 3309 ++ other.reviewerSig.val.extract 3309 3405
  let record ← get ((ElectionLock.codec.decode ⟨16, headerLimit⟩ (f 7)).mapError (·.code))
  unless two.size == 3405 && other.reviewerSig.val.size == 3405 &&
      record.reviewerSig.val.size > two.size do throw (IO.userError "invalid fixture signature widths")
  WireVectors.refuse "roll-amendment.swapped-ecdsa" "amend.signature"
    (verify (replaceReviewer (← bounded swapped)))
  WireVectors.refuse "roll-amendment.truncated-record-signature" "amend.signature"
    (verify (replaceReviewer (← bounded (record.reviewerSig.val.extract 0 3405))))
  let joint ← get (ElectionContext.Keys.read 2 (point g) [point g, point g])
  let history : BallotContext.History := ⟨pin, ContestProof.digest (f 3), pin, joint, [], by decide⟩
  let style :: _ := election.styles | throw (IO.userError "missing fixture style")
  let ctx : Format2.Roll.Context := ⟨history,election.units,style.ballot,1,1,12,policy,true⟩
  let replay := fun c id => Format2.Roll.replay c signed.body.handle ⟨id,0,none⟩ [signed.change]
  let _ ← WireVectors.accept "roll-succession.good" (replay ctx signed.body.oldId)
  WireVectors.refuse "roll-succession.retired-key" "amend.credential"
    (replay ctx signed.body.newId)
  WireVectors.refuse "roll-succession.void-earlier-disabled" "amend.effect"
    (replay {ctx with allowVoid := false} signed.body.oldId)

def run : IO Unit := runFile "tests/fixtures/amended-audit.txt"

end WireVectors.Roll
