// -*- mode: Bluespec; -*-

/// The admission rule of the local intake as pure functions of the stored rows,
/// in the order `accept` in remote/intake.ts makes its checks. intake.qnt runs
/// it. hosted.qnt imports it to compare its own reservation rule with this one.
module admission {
  import verifier.* from "./verifier"

  /// What is wrong with an envelope, if anything. `Unsigned` fails the voter
  /// signature. `BadProof` is signed by the voter over a ballot whose contest
  /// proof Lean rejects.
  type Flaw = Sound | Unsigned | BadProof
  type Packet = { voter: str, revision: int, ballot: str, flaw: Flaw }
  /// What an election fixes for admission: the roll and the half-open window.
  type Rules = { roll: Set[str], start: int, stop: int }
  type Verdict =
    | Verify       // the first part passed and the verifier runs next
    | Admit(Cast)  // a new row, stored together with its receipt
    | Again(Cast)  // an exact retry: the stored receipt of this row
    | Refuse(str)  // an error code, as thrown

  /// `SELECT ... WHERE voter=? AND revision=?`. UNIQUE(voter, revision) gives at
  /// most one row.
  pure def stored(rows: List[Cast], voter: str, revision: int): List[Cast] =
    rows.select(c => c.voter == voter and c.revision == revision)

  /// `SELECT revision ... ORDER BY revision DESC LIMIT 1`, or 0.
  pure def latestRevision(rows: List[Cast], voter: str): int =
    rows.foldl(0, (m, c) => if (c.voter == voter and c.revision > m) c.revision else m)

  /// The exact bytes of an admitted row's envelope, as a client retries them.
  pure def packetOf(c: Cast): Packet =
    { voter: c.voter, revision: c.revision, ballot: c.ballot, flaw: Sound }

  /// `retry()`: an identical stored envelope returns its stored receipt and a
  /// different one at that revision is refused.
  pure def retried(old: Cast, p: Packet): Verdict =
    if (p.flaw == Sound and old.ballot == p.ballot) Again(old)
    else Refuse("revision-conflict")

  /// The first part of `accept`, before `checkEnvelope`.
  pure def precheck(rules: Rules, rows: List[Cast], p: Packet): Verdict = {
    pure val old = stored(rows, p.voter, p.revision)
    if (not(rules.roll.contains(p.voter))) Refuse("unknown-key")
    else if (p.flaw == Unsigned) Refuse("invalid-voter-signature")
    else if (old.length() > 0) retried(old[0], p)
    else if (p.revision != latestRevision(rows, p.voter) + 1) Refuse("revision-conflict")
    else Verify
  }

  /// Whether the transaction of `accept` reads the clock for this envelope. Lean
  /// refuses a bad proof before any transaction, and the retry check answers a
  /// stored revision before the clock is read.
  pure def readsClock(rows: List[Cast], p: Packet): bool =
    p.flaw != BadProof and stored(rows, p.voter, p.revision).length() == 0

  /// The second part of `accept`: Lean's verdict, then the transaction with the
  /// clock reading `time`. `isEnded` is the deadline's latch as stored: an
  /// earlier read of the clock at the deadline or later.
  pure def transact(rules: Rules, rows: List[Cast], isFrozen: bool, isEnded: bool, time: int, p: Packet): Verdict = {
    pure val old = stored(rows, p.voter, p.revision)
    pure val n = rows.length()
    if (p.flaw == BadProof) Refuse("invalid-contest-proof")
    else if (old.length() > 0) retried(old[0], p)
    else if (isFrozen or isEnded or time < rules.start or time >= rules.stop) Refuse("outside-window")
    else if (n > 0 and time < rows[n - 1].time) Refuse("invalid-clock-or-size")
    else if (p.revision != latestRevision(rows, p.voter) + 1) Refuse("revision-conflict")
    else Admit({ slot: n, time: time, voter: p.voter, revision: p.revision, ballot: p.ballot })
  }

  /// The rows after a verdict.
  pure def rowsAfter(rows: List[Cast], v: Verdict): List[Cast] =
    match v {
      | Admit(c) => rows.append(c)
      | _ => rows
    }
}
