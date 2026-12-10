import SafeVote.Box.Tabulate
import SafeVote.Format2.Recording
import SafeVote.Format2.Reissue
import SafeVote.Box.Seal
import SafeVote.Cbor.Tool
import SafeVote.Log.Command
import SafeVote.Format2.HeaderCommand
import SafeVote.Format2.Recorded
import SafeVote.Format2.AmendedAgreement
import SafeVote.Format2.AgreementReport
import SafeVote.Format2.Review
import SafeVote.Format2.AmendedTally
import SafeVote.Format2.AmendedCanvass
import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.TallyReport
import SafeVote.Format2.SumCommand
import SafeVote.Format2.CloseCommand
import SafeVote.Format2.RecordCommand
import SafeVote.Format2.Disposition
import SafeVote.Format2.SetupCommand
import SafeVote.Format2.TestCheckpoint
import SafeVote.Format2.TestEnrollment

open SafeVote.Wire

/-- Read through EOF, or stop as soon as the request exceeds the byte budget. -/
private def readRequest (s : IO.FS.Stream) (limit := maxBytes) : IO ByteArray := do
  let mut bytes := ByteArray.empty
  repeat
    let chunk ← s.read (min 65536 (limit + 1 - bytes.size)).toUSize
    bytes := bytes ++ chunk
    if chunk.isEmpty || bytes.size > limit then return bytes
  return bytes

private def digest (hex : String) : Option ByteArray := do
  guard (hex.utf8ByteSize == 64)
  let b ← Hash.Sha256.Hex.decode? hex
  guard (b.size == 32)
  return b

private inductive Evidence where
  | submission | proposal | appendBallot | recording | extension | tally | agreement | definition | amendedBallot | admissions | amendedCanvass | amendedTally
  | setup (op : SafeVote.Format2.SetupCommand.Op)
  | disposition | operation
  | record (op : SafeVote.Format2.RecordCommand.Op)
  | close (op : SafeVote.Format2.CloseCommand.Operation)
  | sum (op : SafeVote.Format2.SumCommand.Operation)
  | reissue (propose : Bool)
  | review (policy : ByteArray)
  | amendedAgreement | agreementReport | amendedAgreementReport

open SafeVote.Format2 in
private def verify (input : IO.FS.Stream) (args : List String) (kind : Evidence) : IO UInt32 := do
  let some (mode, definitionPin, electionCode) := (do
    let [name,d,e] := args | none
    let mode ← match name with
      | "test" => some (0 : UInt32)
      | "live" => some 1
      | _ => none
    return (mode, ← digest d, ← digest e) : Option (UInt32 × ByteArray × ByteArray))
    | IO.println "refuse invalid-arguments"; return 1
  let limit := match kind with
    | .setup _ => SetupCommand.maxBytes
    | .record _ => RecordCommand.maxBytes
    | .close op => CloseCommand.limit op
    | .sum op => SumCommand.limit op
    | .reissue propose => Reissue.maxBytes propose
    | .appendBallot => Recording.maxBytes
    | .submission | .proposal => 4 + 2 * DefinitionWire.maxBytes
    | .review _ => Review.maxPair
    | .recording => Recorded.maxBytes
    | .extension => 4 + 2 * Recorded.maxBytes
    | .definition | .amendedBallot | .admissions | .amendedCanvass | .amendedTally => DefinitionWire.maxBytes
    | .disposition | .operation | .tally => TallyWire.maxBytes
    | .amendedAgreement | .amendedAgreementReport => 4 + 2 * DefinitionWire.maxBytes
    | .agreement | .agreementReport => 4 + 2 * TallyWire.maxBytes
  let evidence ← readRequest input limit
  let result := match kind with
    | .setup op => SetupCommand.check op mode definitionPin electionCode evidence
    | .record op => RecordCommand.check op mode electionCode evidence
    | .close op => CloseCommand.check op mode definitionPin electionCode evidence
    | .sum op => SumCommand.check op mode definitionPin electionCode evidence
    | .reissue propose => Reissue.check mode definitionPin electionCode evidence propose
    | .appendBallot => Recording.check mode definitionPin electionCode evidence
    | .proposal => Submission.check mode definitionPin electionCode evidence true
    | .submission => Submission.check mode definitionPin electionCode evidence
    | .review policy => Review.check mode definitionPin electionCode policy evidence
    | .recording => Recorded.check mode (definitionPin ++ electionCode ++ evidence)
    | .extension => Recorded.extension mode definitionPin electionCode evidence
    | .agreementReport => AgreementReport.check mode definitionPin electionCode evidence
    | .amendedAgreementReport => AgreementReport.checkAmended mode definitionPin electionCode evidence
    | .amendedAgreement => AmendedAgreement.check mode definitionPin electionCode evidence
    | .amendedTally => AmendedTally.check mode definitionPin electionCode evidence
    | .amendedCanvass => AmendedCanvass.check mode definitionPin electionCode evidence
    | .admissions => AdmissionReport.check mode definitionPin electionCode evidence
    | .amendedBallot => DefinitionReport.ballot mode definitionPin electionCode evidence
    | .definition => DefinitionReport.check mode definitionPin electionCode evidence
    | .operation => Disposition.operation mode definitionPin electionCode evidence
    | .disposition => Disposition.check mode definitionPin electionCode evidence
    | .tally => TallyReport.check mode definitionPin electionCode evidence
    | .agreement => TallyReport.agreement mode definitionPin electionCode evidence
  match result with
  | .ok message => IO.println message; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

/-- Local ballot operations are opt-in. Only the bounded stdin envelope carries
    the operation, voter, marks and randomness. The ordinary verifier does not
    dispatch private requests. Use the same checks as the in-memory bindings. -/
private def privateBox (bytes : ByteArray) : SafeVote.Wire.Decode Lean.Json := do
  let .arr #[.str "safevote-1", .str op, _, _] ← SafeVote.Box.parse bytes | throw "invalid-wire"
  match op with
  | "box-seal" => SafeVote.Box.Seal.request bytes
  | "box-check-body" => SafeVote.Box.Seal.checkBodyRequest bytes
  | "box-challenge" => SafeVote.Box.Seal.challengeRequest bytes
  | _ => throw "invalid-wire"

def main (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  if let op :: rest := args then
    let enrollment : Option SafeVote.Format2.TestEnrollment.Op := match op with
      | "prepare-enrollment" => some .prepare
      | "verify-enrollment" => some .verify
      | "check-enrollment" => some .check
      | _ => none
    if let some step := enrollment then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let bytes ← readRequest input (SafeVote.Format2.TestEnrollment.limit step)
      match SafeVote.Format2.TestEnrollment.check step bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "prepare-checkpoint" || op == "finish-checkpoint" then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let bytes ← readRequest input SafeVote.Format2.TestCheckpoint.maxBytes
      match SafeVote.Format2.TestCheckpoint.check (op == "finish-checkpoint") bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "prepare-test" || op == "review-test" then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let bytes ← readRequest input SafeVote.Format2.SetupCommand.maxBytes
      let step : SafeVote.Format2.SetupCommand.Op := if op == "review-test" then .review else .prepare
      match SafeVote.Format2.SetupCommand.check step 0 .empty .empty bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
  if let "propose-test" :: rest := args then return ← verify input rest (.setup .propose)
  if let "finish-test" :: rest := args then return ← verify input rest (.setup .finish)
  if let "prepare-record" :: rest := args then return ← verify input rest (.record .prepare)
  if let "attach-record" :: rest := args then return ← verify input rest (.record .attach)
  if let "check-signed-row" :: rest := args then return ← verify input rest (.record .compare)
  if let "prepare-voting-close" :: rest := args then return ← verify input rest (.close .voting)
  if let "prepare-canvass-close" :: rest := args then return ← verify input rest (.close .canvass)
  if let "propose-close" :: rest := args then return ← verify input rest (.close .propose)
  if let "check-close" :: rest := args then return ← verify input rest (.close .confirm)
  if let "propose-count" :: rest := args then return ← verify input rest (.close .proposeCount)
  if let "check-count" :: rest := args then return ← verify input rest (.close .confirmCount)
  if let "prepare-sum" :: rest := args then return ← verify input rest (.sum .prepare)
  if let "finish-sum" :: rest := args then return ← verify input rest (.sum .finish)
  if let "rehearse-sum" :: rest := args then return ← verify input rest (.sum .rehearse)
  if let "propose-reissue" :: rest := args then return ← verify input rest (.reissue true)
  if let "check-reissue" :: rest := args then return ← verify input rest (.reissue false)
  if let "check-recording" :: rest := args then return ← verify input rest .appendBallot
  if let "propose-recording" :: rest := args then return ← verify input rest .proposal
  if let "check-submission" :: rest := args then return ← verify input rest .submission
  if let "verify-review" :: rest := args then
    if let [mode,pin,code,hex] := rest then
      if hex.utf8ByteSize == 58 || hex.utf8ByteSize == 2 * SafeVote.Format2.Review.maxPolicy then
        if let some policy := Hash.Sha256.Hex.decode? hex then
          return ← verify input [mode,pin,code] (.review policy)
    IO.println "refuse invalid-arguments"
    return 1
  if let "verify-recorded" :: rest := args then return ← verify input rest .recording
  if let "verify-extension" :: rest := args then return ← verify input rest .extension
  if let "verify-agreement-report" :: rest := args then return ← verify input rest .agreementReport
  if let "verify-amended-agreement-report" :: rest := args then return ← verify input rest .amendedAgreementReport
  if let "verify-agreement" :: rest := args then return ← verify input rest .agreement
  if let "verify-amended-agreement" :: rest := args then return ← verify input rest .amendedAgreement
  if let "verify-amended-tally" :: rest := args then return ← verify input rest .amendedTally
  if let "verify-amended-canvass" :: rest := args then return ← verify input rest .amendedCanvass
  if let "verify-admissions" :: rest := args then return ← verify input rest .admissions
  if let "verify-amended-ballot" :: rest := args then return ← verify input rest .amendedBallot
  if let "verify-definition" :: rest := args then return ← verify input rest .definition
  if let "verify-operation" :: rest := args then return ← verify input rest .operation
  if let "verify-disposition" :: rest := args then return ← verify input rest .disposition
  if let "verify-tally" :: rest := args then return ← verify input rest .tally
  if let "cbor" :: rest := args then return ← SafeVote.Cbor.command input rest
  if args == ["ballot-header"] then
    return ← SafeVote.Format2.HeaderCommand.serve input (← IO.getStdout)
  if args == ["log"] then return ← SafeVote.Log.Command.serve input (← IO.getStdout)
  let result ← match args with
    | [] => do pure (evaluate (← readRequest input))
    | ["tabulate"] => do pure (SafeVote.Box.tabulateRequest (← readRequest input))
    | ["private-box"] => do pure (privateBox (← readRequest input))
    | "private-box" :: _ => pure (.error "invalid-arguments")
    | [mode,pin] => SafeVote.Box.stream input mode pin none
    | ["recount",pin,receipt] => SafeVote.Box.stream input "recount" pin (some receipt)
    | _ => pure (.error "invalid-arguments")
  (← IO.getStdout).putStrLn (render result)
  return if result.isOk then 0 else 1
