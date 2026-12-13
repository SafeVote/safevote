import SafeVote.Format2.CountyElection
import SafeVote.Format2.AmendmentReview

/-! Public findings from a successful detached county rehearsal. Each numbered
entry follows §12.2. Counts and identifiers come from the checked election. -/
namespace CountyReport
open SafeVote SafeVote.Profile SafeVote.Format2
open Lean (Json toJson)

private def step (number : Nat) (name claim : String) (evidence : List (String × Json)) : Json :=
  Json.mkObj [("step", toJson number), ("name", toJson name), ("verdict", "passed"),
    ("claim", toJson claim), ("evidence", Json.mkObj evidence)]

private def hex (d : Digest) := Hash.Sha256.Hex.encode d.val

private def sumResult (s : Tally.Result) : Json := Json.mkObj [
  ("contest", toJson s.contest.val),
  ("groups", toJson (s.groups.map fun (g, totals) =>
    Json.mkObj [("ballots", toJson g.ballots), ("totals", toJson totals)]))]

def render {pin code : Digest} {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
    {log width record} (ok : CountyElection.Checked closed log width record) : Check Json := do
  let election := closed.definition.election
  let rules ← AmendmentReview.ruleRows election.rules
  let v := closed.verified
  let roster := v.admitted.roster.head
  let ceremony := v.admitted.result
  let lock := v.admitted.view.locked.body
  let hd := ElectionContext.definition pin
  let tally := ok.stages.anchored.log
  let located := ok.exported.located
  let exportTip := located.verified.checkpoint
  let openResults := ok.count.counts.map fun r =>
    let b := r.signed.body
    Json.mkObj [("contest", toJson b.contestId.val), ("totals", toJson (b.totals.val.map UInt64.toNat)),
      ("writeIns", toJson (b.writeIns.val.map fun (name, votes) =>
        Json.mkObj [("name", toJson name.val), ("votes", toJson votes.toNat)]))]
  let findings := [
    step 1 "decode" "The verifier decoded the election entries and matched the supplied bodies to their signed digests."
      [("historyEntries", toJson closed.base.snapshot.rows.length), ("tallyEntries", toJson log.rows.length)],
    step 2 "suite" "The pinned definition uses the registered integer suite and its group and scalar widths."
      [("suite", toJson SuiteSpec.int4096.id.val), ("elementBytes", toJson SuiteSpec.int4096.eltBytes.toNat),
       ("scalarBytes", toJson SuiteSpec.int4096.scalarBytes.toNat)],
    step 3 "definition" "The canonical definition matches the supplied pin and passes the county profile's policy and structure checks."
      [("contests", toJson election.contests.length), ("styles", toJson election.styles.length),
       ("units", toJson election.units.length)],
    step 4 "roll" "The ordered registration leaves reproduce the roll root and its declared unit ranges."
      [("registered", toJson roster.size.toNat), ("ranges", toJson roster.ranges.length), ("root", toJson (hex roster.root))],
    step 5 "ceremony" "The signed ceremony and its proofs produced the joint election key and guardian share keys."
      [("rows", toJson ceremony.entries.length), ("guardians", toJson ceremony.keys.count.toNat),
       ("threshold", toJson election.authorities.threshold.toNat), ("digest", toJson (hex ceremony.digest))],
    step 6 "lock" "The issuer and reviewer signed the lock binding this definition, roll and ceremony to the supplied election code."
      [("suiteHash", toJson (hex ElectionContext.suite)), ("definitionHash", toJson (hex hd)),
       ("rollHash", toJson (hex (ElectionContext.roll hd lock.rollHeadDigest))),
       ("electionCode", toJson (hex lock.electionCode))],
    step 7 "log" "The signed tally checkpoint commits to the verified history and suffix in order."
      [("size", toJson tally.checkpoint.size), ("root", toJson (Hash.Sha256.Hex.encode tally.checkpoint.root)),
       ("cosigners", toJson tally.cosigners.length)],
    step 8 "closes" "The voting and canvass closes have their required signatures, positions, prefix roots and recognized fingerprints."
      [("votingPosition", toJson v.record.voting.position), ("canvassPosition", toJson v.record.canvass.position),
       ("votingRoot", toJson (hex v.voting.body.root)), ("canvassRoot", toJson (hex v.canvass.body.root)),
       ("uncheckedVotingFingerprints", toJson v.votingUnknown), ("uncheckedCanvassFingerprints", toJson v.canvassUnknown)],
    step 9 "amendments-and-decisions" "Admission and canvass replay checked the credential changes and decisions under the locked definition."
      [("definitionAmendments", toJson (0 : Nat)), ("rollAmendments", toJson v.admitted.view.witnessed.changes.length),
       ("decisions", toJson v.record.decisions.length)],
    step 10 "ballots" "Each admitted ballot passed the active credential, signature, style, encrypted selection and limit checks."
      [("cast", toJson v.record.ballots.length),
       ("parts", toJson (closed.base.snapshot.ballots.foldl (fun n b => n+b.parts.length) 0))],
    step 11 "counted-set" "The verifier applied the election's replacement and eligibility rules to derive the counted ballots."
      [("counted", toJson v.counted.length)],
    step 12 "sum-tally" "The verifier reconstructed the ciphertext sums from the counted ballots and checked the guardian share proofs and group totals."
      [("results", toJson (ok.stages.sums.results.map sumResult))],
    step 13 "open-tally" "The verifier replayed the shuffle proofs, verified the guardian openings and checked the reported marks and write-ins against the final ciphertext rows."
      [("unit", toJson (hex ok.stages.unit.id)), ("finalStage", toJson (hex ok.stages.final.final)),
       ("stages", toJson (CountyStages.stageHeaders log).length), ("guardians", toJson ok.opened.headers.length),
       ("ranges", toJson ok.stages.ranges.length), ("results", toJson openResults)],
    step 14 "cross-check" "Every opened contest total equals the corresponding column total across the signed sum groups."
      [("contests", toJson ok.count.counts.length),
       ("columns", toJson (ok.count.counts.foldl (fun n r => n + r.signed.body.totals.val.length) 0))],
    step 15 "exports" "The reproduced events file matches the signed export. Its inclusion and consistency proofs link it to the tally checkpoint."
      [("index", toJson located.evidence.index.toNat), ("size", toJson exportTip.size),
       ("root", toJson (Hash.Sha256.Hex.encode exportTip.root)), ("eventsSha256", toJson (Hash.Sha256.Hex.encode (sha record.events)))]]
  return Json.mkObj [("profile", "county-detached-test"), ("definitionPin", toJson (hex pin)),
    ("electionCode", toJson (hex code)), ("rules", rules),
    ("rulesCbor", toJson (Hash.Sha256.Hex.encode (Cbor.encode election.rules))), ("steps", toJson findings)]

end CountyReport
