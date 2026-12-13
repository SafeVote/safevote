import SafeVote.Format2.OpenTally
import SafeVote.Format2.OpenCountStatement

/-! Prepare one canvass signing request from the witnessed close and a signed
    SVU1 suffix. The final checkpoint comes after every count has been signed. -/
namespace SafeVote.Format2.OpenCountDraft
open Profile

inductive Step where
  | statement (raw : Bytes)
  | checkpoint (raw : Bytes)

/-- Recompute the next open contest in definition order. Each preceding sum,
    mix, opening, ballot report and count contributes its authenticated bytes
    to the new count's fingerprint. Once every count has passed, the next
    signing request is the final checkpoint for that exact log. -/
def next (pin code : Digest) (history : Bytes) (x : OpenTally.Input) : Check Step := do
  let view ← OpenTally.preparePrefix pin code history x
  let accepted := view.prefix
  let contests := MixInput.openContests view.closed.definition
  let signedIds := accepted.reports.map (·.signed.body.contestId)
  require (signedIds == (contests.take x.counts.length).map (·.shape.id)) "tally.rows"
  let some contest := contests[x.counts.length]? | return .checkpoint (← OpenTally.proposalText view)
  require (x.log.rows.length + (contests.length - x.counts.length) ≤ 256) "limits.exceeded"
  let id := contest.shape.id
  let totals ← OpenTotals.count id contest.shape.columns accepted.evidence
  let some sum := accepted.sums.results.find? (fun s => s.contest == id) | throw "tally.rows"
  let _ ← OpenCrossCheck.verify totals.columns sum
  let prior := match accepted.reports.getLast? with
    | some last => TallyLog.advance last.prior last.row
    | none => x.beforeCounts (TallyLog.start view.closed.verified)
  return .statement (← OpenCountStatement.encode contest totals prior)

end SafeVote.Format2.OpenCountDraft
