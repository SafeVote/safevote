import SafeVote.Log.Merkle
import SafeVote.Log.Sound

/-! # The witnessed Merkle log

The verification of the log the format 2 draft keeps its record in
(docs/spec/07-log.md): the Merkle tree of RFC 6962 with its proofs (`Merkle`)
and what they establish (`Sound`). -/
