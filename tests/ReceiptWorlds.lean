import SafeVote.Format2.Disposition

/-! Private paired inputs for the receipt-privacy experiment. These fields
come from an authenticated ordinary record and stay in the fixture process. -/
namespace ReceiptWorlds
open SafeVote SafeVote.Format2 SafeVote.Profile

structure World where
  private mk ::
  returning : Nat
  voided : Bool
  trackers : List Bytes
  ballotDigests : List Bytes
  recordDigest : Bytes
  counted : List Bool
  private definition : Bytes
  private election : Bytes
  private admittedEntries : List Bytes
  private signedBallots : List Bytes

private def frame (b : Bytes) := word b.size ++ b

private def ballot (raw : Bytes) (item : LockedLog.Earlier) : Bytes :=
  "SVB1".toUTF8 ++ frame raw ++ frame item.header ++ frame item.credential ++
    word item.parts.length ++ join (item.parts.map frame)

private structure Admission where
  handle : Bytes
  credential : Bytes
  submission : Bytes

private def project (code : Digest) (rows : List RollPrefix.Row) (r : Disposition.Row)
    (item : LockedLog.Earlier) : Check Admission := do
  let some row := rows[r.position]? | throw "private.position"
  let entry ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ row.raw
  let h ← BallotHeader.bind 1 code entry item.header
  require (r.tracker == entry.id.val && r.revision == h.revision &&
    sha item.credential == h.credentialId.val) "private.admission"
  return ⟨h.handle.val,item.credential,ballot row.raw item⟩

/-- Voter A casts first at position 7 and B at 8. Exactly one of them casts
revision 2 at position 9 with the same credential. Signed withdrawals and the
verified count distinguish a void outcome from an ordinary replacement. -/
def read (pin code raw : ByteArray) : Except String World := do
  let d ← DefinitionReport.digest pin
  let e ← DefinitionReport.digest code
  let v ← TallyReport.read .test d e raw
  let snapshot := v.base.snapshot
  let dispositions := Disposition.ballots v.closed
  require (dispositions.map (·.position) == [7,8,9] && dispositions.map (·.revision) == [1,1,2] &&
    snapshot.ballots.length == 3) "private.position"
  let admissions ← (dispositions.zip snapshot.ballots).mapM fun (r,item) => project e snapshot.rows r item
  let [a,b,last] := admissions | throw "private.admission"
  require (a.handle != b.handle && a.credential != b.credential) "private.voters"
  let returning ←
    if last.handle == a.handle && last.credential == a.credential then pure 0
    else if last.handle == b.handle && last.credential == b.credential then pure 1
    else throw "private.return"
  let trackers := dispositions.map (·.tracker)
  let counted := dispositions.map (·.counted)
  require trackers.Nodup "private.disposition"
  let voided := v.closed.counted.isEmpty
  let [contest] := v.tally.results | throw "private.total"
  require (contest.contest.val == "city") "private.total"
  if voided then
    require (counted == [false,false,false]) "private.disposition"
    let decisions := v.closed.record.decisions
    let withdrawn := fun (handle : Bytes) => decisions.any fun r =>
      r.handle == handle && r.tracker.isNone && r.status == "not-counted" && r.reason == "reason.withdrawn"
    require (decisions.length == 2 && withdrawn a.handle && withdrawn b.handle) "private.withdrawal"
    require contest.groups.isEmpty "private.total"
  else
    require (counted == [returning != 0,returning == 0,true] && v.closed.counted.length == 2)
      "private.disposition"
    let [(group,totals)] := contest.groups | throw "private.total"
    require (group.ballots == 2 && totals == [1,1]) "private.total"
  let signedBallots := admissions.map Admission.submission
  return ⟨returning,voided,trackers,signedBallots.map sha,sha raw,counted,
    pin,code,(snapshot.rows.take 10).map RollPrefix.Row.raw,signedBallots⟩

/-- In both outcome classes, voter A versus voter B returns only after the
two original signed admissions and their shared log prefix. -/
def checkPair (a b : World) : Except String Unit := do
  require (a.voided == b.voided) "private.disposition"
  require (a.definition == b.definition && a.election == b.election &&
    a.admittedEntries.take 9 == b.admittedEntries.take 9 && a.signedBallots.take 2 == b.signedBallots.take 2 &&
    a.trackers.take 2 == b.trackers.take 2) "private.prefix"
  require (a.returning == 0 && b.returning == 1 && a.recordDigest != b.recordDigest &&
    a.trackers[2]? != b.trackers[2]?) "private.worlds"

/-- With the returning voter fixed, changing the outcome preserves the
exact three signed submissions and the log through the returning admission. -/
def checkWithdrawal (regular withdrawn : World) : Except String Unit := do
  require (!regular.voided && withdrawn.voided) "private.disposition"
  require (regular.definition == withdrawn.definition && regular.election == withdrawn.election &&
    regular.returning == withdrawn.returning && regular.trackers == withdrawn.trackers &&
    regular.admittedEntries == withdrawn.admittedEntries && regular.signedBallots == withdrawn.signedBallots &&
    regular.recordDigest != withdrawn.recordDigest) "private.prefix"

end ReceiptWorlds
