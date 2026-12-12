import SafeVote.Profile.Crypto

/-! Compare the original review with a newly computed private review. -/
namespace SafeVote.Format2.DraftChallenge
open Profile

def agrees (savedStatement savedTracker recomputedStatement recomputedTracker : Bytes) : Bool :=
  !recomputedStatement.isEmpty && savedStatement == recomputedStatement &&
  savedTracker == recomputedTracker && recomputedTracker == sha recomputedStatement

end SafeVote.Format2.DraftChallenge
