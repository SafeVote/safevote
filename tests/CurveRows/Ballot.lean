import CurveRows.Part
import SafeVote.Format2.Affidavit

/-! Row-level signatures, linkage and contest proofs for the same test voter
in the two suite contexts. Eligibility and witnessed placement require a log. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def signedHeader (election : Definition.Election) (code : Digest)
    (entry : LogEntry) (wire credential : Bytes) : Check (BallotHeader × Credential) := do
  let h ← BallotHeader.bind 1 code entry wire
  let key ← Credential.read election.policy.allowed election.authorities.authorities
    h.credentialId credential
  require (SignedBallot.signatureAt 1 code key h) "ballot.signature"
  return (h,key)

private def signedAffidavit (code : Digest) (key : Credential) (entry : LogEntry) (wire : Bytes) :
    Check Affidavit.Body := do
  let b ← Affidavit.bind code entry wire
  Affidavit.verifySignature code key b
  return b

private def flipLast (raw : Bytes) : Bytes :=
  let i := raw.size - 1
  raw.set! i (raw[i]! ^^^ 1)

def ballot (c : Context) : IO Unit := do
  let rules := c.election
  let [credential, part] ← c.get "ballot-evidence" | throw (IO.userError "missing credential or part")
  let (entry, raw) ← c.row "ballot-header"
  let (header, key) ← IO.ofExcept (signedHeader rules c.code entry raw credential)
  let [style] := rules.styles | throw (IO.userError "expected one ballot style")
  IO.ofExcept (BallotPart.checkStyle style.ballot header)
  let [shape] := style.ballot.contests | throw (IO.userError "expected one ballot contest")
  let [(contest,expected)] := header.parts.val | throw (IO.userError "expected one signed part")
  unless shape.id == contest && contest.val == "city" && header.styleId.val == "west" &&
      header.state == 0 && header.revision == 1 && BallotHeader.codec.encode header == raw do
    throw (IO.userError "wrong ballot revision, style or contest")
  let hb := (BallotHeader.binding c.code header).digest
  if c.curve then checkPart shape hb expected c.joint part
  else IO.ofExcept (ContestProof.verify shape ContestRandomness.profileBudget hb (num c.joint) expected part)

  refused (signedHeader rules c.other entry raw credential) "row.id"
  let otherId := ContestProof.digest (BallotHeader.signingInput 1 c.other header)
  refused (signedHeader rules c.other {entry with id := otherId} raw credential) "ballot.signature"
  let bad := flipLast raw
  refused (signedHeader rules c.code {entry with bodyDigest := ContestProof.digest bad} bad credential)
    "ballot.signature"

  let (e, body) ← c.row "affidavit-commit"
  let oath ← IO.ofExcept (signedAffidavit c.code key e body)
  unless oath.handle == header.handle && oath.tracker == entry.id && oath.time == 15 &&
      oath.commitment == ContestProof.digest "synthetic affidavit commitment".toUTF8 &&
      Affidavit.codec.encode oath == body do
    throw (IO.userError "affidavit does not identify the signed ballot and expected commitment")
  refused (signedAffidavit c.other key e body) "row.id"
  let otherOath := ContestProof.digest (Affidavit.signingInput c.other oath)
  refused (signedAffidavit c.other key {e with id := otherOath} body) "row.signature"
  let changed := flipLast body
  refused (signedAffidavit c.code key {e with bodyDigest := ContestProof.digest changed} changed)
    "row.signature"

end CurveRows
