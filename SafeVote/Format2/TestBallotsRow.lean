import SafeVote.Format2.OpenPlaintext

/-! Prepare the binary city contest's opened ballots for the test canvass.
    The caller obtains the unit, final stage, ceremony keys and canvass root
    from the signed election. Both guardians' openings must match that stage. -/
namespace SafeVote.Format2.TestBallotsRow
open Profile

/-- Try the two allowed marks with the same cell verifier used in the recount. -/
private def mark (scope : WriteInOpening.Scope) (keys : ElectionContext.Keys) (weights : List Nat)
    (row : WriteInOpening.Row) (guardians : List WriteInOpening.Guardian) (column : Nat) :
    Check UInt64 := do
  let check := OpenPlaintext.checkMark scope keys weights row guardians column 1
  match check 0 with
  | .ok () => return 0
  | .error "tally.opened" => check 1; return 1
  | .error reason => throw reason

private def openBallot (code root unit : Digest) (keys : ElectionContext.Keys) (weights : List Nat)
    (chunks : OpenPlaintext.Chunks) (row : WriteInOpening.Row) (i : Nat) :
    Check BallotsRow.Opened := do
  let guardians ← OpenPlaintext.selectCells chunks i 2
  let scope := WriteInOpening.Scope.mk code root unit i.toUInt64
  let yes ← mark scope keys weights row guardians 0
  let no ← mark scope keys weights row guardians 1
  let marks : BallotsRow.Items UInt64 0 := ⟨[yes,no],by simp [BallotPart.maxBytes]⟩
  return ⟨BallotsRow.auditId code unit row,⟨[marks],by simp [BallotPart.maxBytes]⟩,
    ⟨[],by simp⟩⟩

/-- With no signature, return the exact ballot-row signing message. With the
    sole canvass member's signature, return the verified public attachment.
    The fixture has one chunk of one to three ballots and no write-in slots. -/
def reports (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (stage : OpenRow.SuppliedStage) (openings : List OpenRow.Attachment) (signatures : List Bytes) :
    Check (Except Bytes (Array BallotsRow.Attachment)) := do
  require (a.threshold == 2 && a.guardians.length == 2 && keys.count == 2 && a.canvass.length == 1)
    "class.unsupported"
  let #[rows] := stage.chunks | throw "tally.rows"
  require (0 < rows.size && rows.size ≤ 3 && rows.all (fun row => row.size == 2)) "tally.rows"
  require ((signatures.take 2).length ≤ 1) "row.signature"
  let tables ← OpenRow.verifyTables a code stage openings
  let chunks ← OpenPlaintext.selectChunks tables 0 rows.size
  let weights := OpenPlaintext.quorumWeights tables
  let ballots ← rows.toList.zipIdx.mapM fun (row,i) => openBallot code root stage.unit keys weights chunks row i
  if h : 1 ≤ ballots.length ∧ ballots.length ≤ BallotPart.maxBytes then
    let draft : BallotsRow.Body := ⟨stage.unit,0,⟨ballots,h⟩,0,⟨.empty,by decide⟩⟩
    let message := BallotsRow.message code draft
    let some sig := signatures.head? | return .error message
    if size : sig.size ≤ headerLimit then
      let body := BallotsRow.codec.encode {draft with signature := ⟨sig,size⟩}
      let entry : LogEntry := ⟨.of "ballots-row",1,true,ContestProof.digest message,ContestProof.digest body,
        [.bytes stage.unit.val,.uint 0]⟩
      let attachments := #[BallotsRow.Attachment.mk (LogEntry.codec.encode entry) body]
      let checked ← BallotsRow.verify a code stage attachments
      OpenPlaintext.checkBodies code root keys a.threshold.toNat stage [⟨2,1,none⟩] tables checked
      return .ok attachments
    throw "row.oversize"
  throw "tally.rows"

end SafeVote.Format2.TestBallotsRow
