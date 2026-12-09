// -*- mode: Bluespec; -*-

/// The rule the Lean verifier applies to the cast rows of a public record,
/// with cryptography abstract. It is a transcription of `nextRevision`,
/// `replace`, `Board.admit` and `Board.status` in SafeVote/Box/Recount.lean and of
/// `ticket` in SafeVote/Box/Protocol.lean. The models import it so that the rule
/// by which an intake admits a revision is compared with the rule by which the
/// verifier later counts it.
///
/// Abstraction. A signature or proof is valid or it is not. A `ballot` names the
/// exact signed bytes of one envelope, so two envelopes with the same choices and
/// different randomness or a different PSS salt are different ballots. The
/// tracker H("cast", pin, body) is the triple (voter, revision, ballot).
module verifier {
  type Option[a] = Some(a) | None

  /// One `["cast", envelope, ticket]` row: the ticket's signed position and time,
  /// and what the tracker commits to.
  type Cast = { slot: int, time: int, voter: str, revision: int, ballot: str }

  /// The fields of `Board` that admission reads and writes. `error` is "" until a
  /// row is refused, after which the board stays refused, as `step` throws.
  type Board = {
    error: str,
    count: int,
    lastTime: int,
    effective: str -> Cast,
  }

  pure val emptyBoard: Board = { error: "", count: 0, lastTime: 0, effective: Map() }

  /// `nextRevision`: one more than the revision that currently counts for this
  /// key, or 1 for a key with no row yet.
  pure def nextRevision(effective: str -> Cast, voter: str): int =
    if (effective.keys().contains(voter)) effective.get(voter).revision + 1 else 1

  /// `Board.admit`, in the order of its checks. `ticket` requires a time inside
  /// the half-open window. The position must be the next one and times must not
  /// go back. The key must be on the roll. `replace` requires the immediate next
  /// revision and makes this row the one that counts.
  pure def admit(b: Board, c: Cast, roll: Set[str], start: int, stop: int): Board =
    if (b.error != "") b
    else if (not(start <= c.time and c.time < stop)) { ...b, error: "invalid-receipt" }
    else if (not(c.slot == b.count and b.lastTime <= c.time)) { ...b, error: "invalid-order" }
    else if (not(roll.contains(c.voter))) { ...b, error: "invalid-admission" }
    else if (c.revision != nextRevision(b.effective, c.voter)) { ...b, error: "revision-conflict" }
    else {
      error: "",
      count: b.count + 1,
      lastTime: c.time,
      effective: b.effective.put(c.voter, c),
    }

  /// The board after every row of a record, in order.
  pure def replay(rows: List[Cast], roll: Set[str], start: int, stop: int): Board =
    rows.foldl(emptyBoard, (b, c) => admit(b, c, roll, start, stop))

  /// Two rows carry the same tracker.
  pure def sameTracker(a: Cast, b: Cast): bool =
    a.voter == b.voter and a.revision == b.revision and a.ballot == b.ballot

  /// `Board.status` for a ticket whose signature is valid, against the rows of a
  /// record the verifier accepted. `found` in Lean is set by the row whose
  /// position, time and tracker all equal the ticket's.
  pure def receiptStatus(rows: List[Cast], b: Board, t: Cast): str =
    if (t.slot >= b.count) "outside-close"
    else if (not(rows[t.slot].time == t.time and sameTracker(rows[t.slot], t))) "slot-conflict"
    else if (sameTracker(b.effective.get(t.voter), t)) "counted"
    else "superseded"

  /// The terminal digest H("close", pin, count, chain) commits to the signed
  /// statements of every row in order, so two records have the same close exactly
  /// when they have the same rows. The models use the rows themselves.
  type Close = List[Cast]

  /// Whether `shorter` is a prefix of `longer`.
  pure def isPrefix(shorter: List[Cast], longer: List[Cast]): bool = and {
    shorter.length() <= longer.length(),
    shorter.indices().forall(i => shorter[i] == longer[i]),
  }
}
