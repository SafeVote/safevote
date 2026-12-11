import SafeVote.Log.Merkle
import SafeVote.Log.Stream
import SafeVote.Log.Sound
import SafeVote.Log.Text
import SafeVote.Log.Note
import SafeVote.Log.Signature
import SafeVote.Log.Policy
import SafeVote.Log.Exchange
import SafeVote.Log.Quorum
import SafeVote.Log.Tiles
import SafeVote.Log.Command

/-! # The witnessed Merkle log

The verification of the log the format 2 draft keeps its record in
(docs/spec/07-log.md): the Merkle tree of RFC 6962 with its proofs (`Merkle`)
and what they establish (`Sound`), the signed notes and checkpoints of the
C2SP formats (`Text`, `Note`), signature types that may carry several keys and
signatures (`Signature`), the rule for which checkpoints a verifier accepts
(`Policy`) and what acceptance implies (`Quorum`), tiles (`Tiles`), the offline
witness exchange and proof formats (`Exchange`), and the `log` mode of the executable that the differential tests drive (`Command`).

The specifications followed are c2sp.org/signed-note@v1.1.0,
c2sp.org/tlog-checkpoint@v1.1.0, c2sp.org/tlog-cosignature@v1.1.0,
c2sp.org/tlog-tiles@v1.0.0 and c2sp.org/tlog-witness@v1.1.0. -/
