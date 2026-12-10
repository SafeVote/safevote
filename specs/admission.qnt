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

  /// On either locked read a stored revision is answered before the clock.
  /// A fresh revision reads it even if its proof or revision will be refused.
  pure def fresh(rows: List[Cast], p: Packet): bool =
    stored(rows, p.voter, p.revision).length() == 0

  pure def precheckReadsClock(rules: Rules, rows: List[Cast], p: Packet): bool =
    p.flaw != Unsigned and rules.roll.contains(p.voter) and fresh(rows, p)

  /// The verifier rejects a bad proof before the second transaction starts.
  pure def readsClock(rows: List[Cast], p: Packet): bool =
    p.flaw == Sound and fresh(rows, p)

  /// Both transactions inspect the current rows and window under lock. Only
  /// the second can append. Callers commit a deadline read even on refusal.
  pure def inspect(rules: Rules, rows: List[Cast], isFrozen: bool, isEnded: bool, time: int, p: Packet): Verdict = {
    pure val old = stored(rows, p.voter, p.revision)
    pure val n = rows.length()
    if (old.length() > 0) retried(old[0], p)
    else if (isFrozen or isEnded or time < rules.start or time >= rules.stop) Refuse("outside-window")
    else if (n >= 4294967295 or (n > 0 and time < rows[n - 1].time)) Refuse("invalid-clock-or-size")
    else if (p.revision != latestRevision(rows, p.voter) + 1) Refuse("revision-conflict")
    else Verify
  }

  pure def precheck(rules: Rules, rows: List[Cast], isFrozen: bool, isEnded: bool, time: int, p: Packet): Verdict =
    if (p.flaw == Unsigned) Refuse("invalid-voter-signature")
    else if (not(rules.roll.contains(p.voter))) Refuse("unknown-key")
    else inspect(rules, rows, isFrozen, isEnded, time, p)

  /// Only packets that passed precheck can reach this step. A successful
  /// verifier result cannot authorize a write against the earlier snapshot.
  pure def transact(rules: Rules, rows: List[Cast], isFrozen: bool, isEnded: bool, time: int, p: Packet): Verdict = {
    if (p.flaw == BadProof) Refuse("invalid-contest-proof")
    else {
      pure val checked = inspect(rules, rows, isFrozen, isEnded, time, p)
      if (checked != Verify) checked
      else Admit({ slot: rows.length(), time: time, voter: p.voter, revision: p.revision, ballot: p.ballot })
    }
  }

  /// The rows after a verdict.
  pure def rowsAfter(rows: List[Cast], v: Verdict): List[Cast] =
    match v {
      | Admit(c) => rows.append(c)
      | _ => rows
    }
}
