import SafeVote.Format2.DeviceInclusion
import SafeVote.Format2.FetchBudget
import SafeVote.Format2.PolicyPreset
import SafeVote.Format2.PresetReport
import SafeVote.Format2.FileExport
import SafeVote.Format2.EntryCodec
import SafeVote.BoundedInput
import SafeVote.Format2.ScheduleAppend
import SafeVote.Format2.ScheduleDraft
import SafeVote.Format2.ClockCommand
import SafeVote.Format2.SigningInput
import SafeVote.Format2.ApprovedRoster
import SafeVote.Format2.DeviceAssignment
import SafeVote.Format2.Recording
import SafeVote.Format2.ObserverApprovalCommand
import SafeVote.Format2.ObserverHistoryCommand
import SafeVote.Format2.ObserverApproval
import SafeVote.Format2.Pending
import SafeVote.Format2.Reissue
import SafeVote.Format2.Recorded
import SafeVote.Format2.AmendedAgreement
import SafeVote.Format2.AgreementReport
import SafeVote.Format2.Review
import SafeVote.Format2.Receipt
import SafeVote.Format2.OpenReceipt
import SafeVote.Format2.AdmissionReceipt
import SafeVote.Format2.ObserverContinuity
import SafeVote.Format2.AmendedReceipt
import SafeVote.Format2.AmendedCanvass
import SafeVote.Format2.Affidavit
import SafeVote.Format2.AdmissionPrefix
import SafeVote.Format2.OpeningReport
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.TallyReport
import SafeVote.Format2.OpenTallyReport
import SafeVote.Format2.OpenCountDraft
import SafeVote.Format2.SumCommand
import SafeVote.Format2.CloseCommand
import SafeVote.Format2.CountStream
import SafeVote.Format2.RecordingStream
import SafeVote.Format2.CountKey
import SafeVote.Format2.RecordCommand
import SafeVote.Format2.Retention
import SafeVote.Format2.RosterApproval
import SafeVote.Format2.SetupCommand
import SafeVote.Format2.OpenRecording
import SafeVote.Format2.OpenStore
import SafeVote.Format2.TestOpenUnit
import SafeVote.Format2.TestCheckpoint
import SafeVote.Format2.TestEnrollment
import SafeVote.Format2.WebAuthnGrant
import SafeVote.Format2.PlatformChallenge
import SafeVote.Format2.PlatformAttachment

namespace SafeVote.Format2.Command

private def digest (hex : String) : Option ByteArray := do
  guard (hex.utf8ByteSize == 64)
  let b ← Hash.Sha256.Hex.decode? hex
  guard (b.size == 32)
  return b

private def canonicalDigest (hex : String) : Option ByteArray := do
  let pin ← digest hex
  guard (Hash.Sha256.Hex.encode pin == hex)
  return pin

private def presetReport (pin : ByteArray) (closes : UInt64) (input : ByteArray) :
    Except String String := do
  let bound := PolicyPreset.maxBytes
  Profile.require (input.size ≤ 8 + 2 * bound) "limits.exceeded"
  let (body, cursor) ← PacketReader.frame bound false {input}
  let (policy, cursor) ← PacketReader.frame bound false cursor
  Profile.require (cursor.pos == input.size) "invalid-wire"
  let checked ← PolicyPreset.verify Definition.profileCaps closes (← DefinitionReport.digest pin) body policy
  return (Lean.Json.mkObj [
    ("name", Lean.toJson checked.name.val),
    ("jurisdiction", Lean.toJson checked.jurisdiction),
    ("openFields", Lean.toJson (checked.openFields.map (·.val)))]).compress

/-- Find the original position of a submitted statement in a verified history.
    This is only a lookup. The recorder must still verify the entire candidate
    (including its new signature and parts) at the original predecessor before
    releasing the first receipt. See AdmissionReceipt.signed_presence. -/
private def locateRecording (mode : UInt32) (definition election input : ByteArray) :
    Except String String := do
  Profile.require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (history, submission) ← TallyReport.pair DefinitionWire.maxBytes input
  let prior ← Submission.checkPrior pin code history
  let missing := (Lean.Json.mkObj [("check", Lean.toJson "missing")]).compress
  let .ok ballot := SubmissionWire.read submission | return missing
  let .ok header := BallotHeader.bind 1 code ballot.decoded ballot.body.header | return missing
  let .found row := AdmissionReceipt.locate prior.checked.receipts ballot.decoded.id header.revision
    | return missing
  return (Lean.Json.mkObj [("check", Lean.toJson "located"), ("position", Lean.toJson row.position),
    ("tracker", Lean.toJson (Hash.Sha256.Hex.encode row.tracker.val))]).compress

/-- A prefix is an SVU1 with an empty note and zero or more completed count
    rows. The final note still has to be witnessed and the whole file verified. -/
private def openCountStep (mode : UInt32) (definition election input : ByteArray) :
    Except String String := do
  Profile.require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let (history, suffix) ← OpenTallyWire.unpack input
  let (field, raw) ← match ← OpenCountDraft.next pin code history suffix with
    | .statement raw => do
      Profile.require (raw.size ≤ TallyWire.maxBytes) "limits.exceeded"
      pure ("statement", raw)
    | .checkpoint text => pure ("checkpoint", text)
  let some b64 := String.fromUTF8? (Log.base64 raw) | throw "invalid-wire"
  return (Lean.Json.mkObj [(field, Lean.toJson b64)]).compress

private inductive Evidence where
  | openCount | openUnit
  | locateRecording | submission | proposal | appendBallot | recording | extension | tally | openTally | agreement | definition | amendedBallot | admissions | admissionPrefix | amendedCanvass | canvassRules | amendedTally
  | file (kind : FileExport.Kind) (op : FileExport.Mode) (generated : String)
  | openAdmissions | openProposal | openAppend
  | openStoreHead | openLocate | openPrefix
  | openSetup (op : SafeVote.Format2.SetupCommand.Op)
  | setup (op : SafeVote.Format2.SetupCommand.Op)
  | affidavit | disposition | operation | retention | window | scheduleReview | opening | openingStart | countKey | approvedRoster | deviceAssignment | pending | pendingPair | observerHistory | observerRecency | observerApproval
  | record (op : SafeVote.Format2.RecordCommand.Op)
  | close (op : SafeVote.Format2.CloseCommand.Operation)
  | openSum (op : SafeVote.Format2.SumCommand.Operation)
  | sum (op : SafeVote.Format2.SumCommand.Operation)
  | scheduleDraft (assemble : Bool)
  | scheduleAppend (propose : Bool)
  | reissue (propose : Bool)
  | reservedReissue
  | review (policy : ByteArray)
  | heldClose (canvass : Bool)
  | platformGrant
  | platformChallenge
  | platformAttachment
  | receiptLookup | openReceipt
  | admissionReceipt
  | observerContinuity
  | amendedReceipt | amendedAgreement | agreementReport | amendedAgreementReport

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
    | .openUnit => TestOpenUnit.maxBytes
    | .openTally | .openCount => OpenTallyWire.maxBytes
    | .platformGrant => WebAuthnGrant.maxBytes
    | .platformChallenge => PlatformChallenge.maxBytes
    | .platformAttachment => PlatformAttachment.maxBytes
    | .affidavit => Affidavit.maxBytes
    | .file k op _ => FileExport.limit k op
    | .setup _ | .openSetup _ => SetupCommand.maxBytes
    | .openAdmissions | .openStoreHead => DefinitionWire.maxBytes
    | .openLocate | .openPrefix => 4 + 2 * DefinitionWire.maxBytes
    | .approvedRoster => ApprovedRoster.maxBytes
    | .deviceAssignment => DeviceAssignment.maxBytes
    | .countKey => CountKey.maxBytes
    | .reservedReissue => Reissue.maxReservedBytes
    | .record _ => RecordCommand.maxBytes
    | .close op => CloseCommand.limit op
    | .sum op | .openSum op => SumCommand.limit op
    | .scheduleDraft _ => ScheduleDraft.maxBytes
    | .scheduleAppend propose | .reissue propose => Reissue.maxBytes propose
    | .observerApproval => ObserverApproval.maxBytes
    | .observerHistory => ObserverHistory.maxBytes
    | .observerRecency => ObserverHistory.maxAssessmentBytes
    | .pending => Pending.maxBytes
    | .pendingPair => Pending.maxPairBytes
    | .appendBallot | .openAppend => Recording.maxBytes
    | .receiptLookup => Receipt.maxBytes
    | .openReceipt => OpenReceipt.maxBytes
    | .admissionReceipt => AdmissionReceipt.maxBytes
    | .observerContinuity => ObserverContinuity.maxBytes
    | .amendedReceipt => AmendedReceipt.maxBytes
    | .locateRecording | .submission | .proposal | .openProposal => 4 + 2 * DefinitionWire.maxBytes
    | .review _ => Review.maxPair
    | .recording => Recorded.maxBytes
    | .extension => 4 + 2 * Recorded.maxBytes
    | .definition | .amendedBallot | .admissions | .opening | .openingStart | .window | .scheduleReview | .amendedCanvass | .canvassRules | .amendedTally => DefinitionWire.maxBytes
    | .retention => 8 + TallyWire.maxBytes
    | .disposition | .operation | .tally => TallyWire.maxBytes
    | .admissionPrefix | .amendedAgreement | .amendedAgreementReport => 4 + 2 * DefinitionWire.maxBytes
    | .agreement | .agreementReport | .heldClose _ => 4 + 2 * TallyWire.maxBytes
  let evidence ← readRequest input limit
  let result := match kind with
    | .platformGrant => WebAuthnGrant.check mode definitionPin electionCode evidence
    | .platformChallenge => PlatformChallenge.check mode definitionPin electionCode evidence
    | .platformAttachment => PlatformAttachment.check mode definitionPin electionCode evidence
    | .file k op generated => FileExport.run k op generated mode definitionPin electionCode evidence
    | .openAdmissions => OpenAdmission.report mode definitionPin electionCode evidence
    | .openStoreHead => OpenStore.head mode definitionPin electionCode evidence
    | .openLocate => OpenStore.locate mode definitionPin electionCode evidence
    | .openPrefix => OpenStore.prefix mode definitionPin electionCode evidence
    | .openSetup op => SetupCommand.checkOpen op mode definitionPin electionCode evidence
    | .setup op => SetupCommand.check op mode definitionPin electionCode evidence
    | .approvedRoster => ApprovedRoster.check mode definitionPin electionCode evidence
    | .deviceAssignment => DeviceAssignment.check mode definitionPin electionCode evidence
    | .countKey => CountKey.check mode definitionPin electionCode evidence
    | .record op => RecordCommand.check op mode electionCode evidence
    | .close op => CloseCommand.check op mode definitionPin electionCode evidence
    | .openSum op => SumCommand.checkOpen op mode definitionPin electionCode evidence
    | .sum op => SumCommand.check op mode definitionPin electionCode evidence
    | .reservedReissue => Reissue.checkReserved mode definitionPin electionCode evidence
    | .reissue propose => Reissue.check mode definitionPin electionCode evidence propose
    | .observerApproval => ObserverApproval.check mode definitionPin electionCode evidence
    | .observerHistory => ObserverHistory.check mode definitionPin electionCode evidence
    | .observerRecency => ObserverHistory.assess mode definitionPin electionCode evidence
    | .pending => Pending.check mode definitionPin electionCode evidence
    | .pendingPair => Pending.checkPair mode definitionPin electionCode evidence
    | .openProposal => OpenRecording.propose mode definitionPin electionCode evidence
    | .openAppend => OpenRecording.check mode definitionPin electionCode evidence
    | .appendBallot => Recording.check mode definitionPin electionCode evidence
    | .locateRecording => locateRecording mode definitionPin electionCode evidence
    | .proposal => Submission.check mode definitionPin electionCode evidence true
    | .submission => Submission.check mode definitionPin electionCode evidence
    | .review policy => Review.check mode definitionPin electionCode policy evidence
    | .recording => Recorded.check mode (definitionPin ++ electionCode ++ evidence)
    | .extension => Recorded.extension mode definitionPin electionCode evidence
    | .heldClose canvass => TallyReport.checkHeldClose canvass mode definitionPin electionCode evidence
    | .agreementReport => AgreementReport.check mode definitionPin electionCode evidence
    | .amendedAgreementReport => AgreementReport.checkAmended mode definitionPin electionCode evidence
    | .amendedAgreement => AmendedAgreement.check mode definitionPin electionCode evidence
    | .receiptLookup => Receipt.check mode definitionPin electionCode evidence
    | .openReceipt => OpenReceipt.check mode definitionPin electionCode evidence
    | .admissionReceipt => AdmissionReceipt.check mode definitionPin electionCode evidence
    | .observerContinuity => ObserverContinuity.check mode definitionPin electionCode evidence
    | .amendedReceipt => AmendedReceipt.check mode definitionPin electionCode evidence
    | .amendedTally => AmendedTally.check mode definitionPin electionCode evidence
    | .canvassRules => AmendedCanvass.reviewRules mode definitionPin electionCode evidence
    | .amendedCanvass => AmendedCanvass.check mode definitionPin electionCode evidence
    | .admissionPrefix => AdmissionPrefix.check mode definitionPin electionCode evidence
    | .scheduleDraft assemble => ScheduleDraft.check definitionPin electionCode evidence assemble
    | .scheduleAppend propose => ScheduleAppend.check definitionPin electionCode evidence propose
    | .scheduleReview => ScheduleReview.check definitionPin electionCode evidence
    | .window => ClockCommand.window definitionPin electionCode evidence
    | .openingStart => OpeningReport.checkStart mode definitionPin electionCode evidence
    | .opening => OpeningReport.check mode definitionPin electionCode evidence
    | .affidavit => Affidavit.check mode definitionPin electionCode evidence
    | .admissions => AdmissionReport.check mode definitionPin electionCode evidence
    | .amendedBallot => DefinitionReport.ballot mode definitionPin electionCode evidence
    | .definition => DefinitionReport.check mode definitionPin electionCode evidence
    | .retention => Retention.check mode definitionPin electionCode evidence
    | .operation => Disposition.operation mode definitionPin electionCode evidence
    | .disposition => Disposition.check mode definitionPin electionCode evidence
    | .openUnit => TestOpenUnit.check mode definitionPin electionCode evidence
    | .openCount => openCountStep mode definitionPin electionCode evidence
    | .openTally => OpenTallyReport.check mode definitionPin electionCode evidence
    | .tally => TallyReport.check mode definitionPin electionCode evidence
    | .agreement => TallyReport.agreement mode definitionPin electionCode evidence
  match result with
  | .ok message => IO.println message; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

/-- Reject unknown commands before reading any request bytes. -/
def run (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  if let op :: rest := args then
    if let some (kind, action) := FileExport.operation? op then
      if kind.dated then
        let [mode,pin,code,generated] := rest | IO.println "refuse invalid-arguments"; return 1
        return ← verify input [mode,pin,code] (.file kind action generated)
      return ← verify input rest (.file kind action "")
    if op == "prepare-platform-replacement" then return ← verify input rest .platformGrant
    if op == "challenge-platform-replacement" then return ← verify input rest .platformChallenge
    if op == "attach-platform-replacement" then return ← verify input rest .platformAttachment
    if op == "verify-device-inclusion" then
      let some (pin, code) := (do
        let ["test", d, e] := rest | none
        return (← digest d, ← digest e))
        | IO.println "refuse invalid-arguments"; return 1
      match DeviceInclusion.check pin code (← readRequest input DeviceInclusion.maxBytes) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "decide-device-fetch" then
      unless rest == ["test"] do
        IO.println "refuse invalid-arguments"
        return 1
      match FetchBudget.check (← readRequest input FetchBudget.inputBytes) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "verify-preset-definition" || op == "verify-preset-tally" then
      let some (pin, code, preset) := (do
        let ["test", d, e, p] := rest | none
        return (← canonicalDigest d, ← canonicalDigest e, ← canonicalDigest p))
        | IO.println "refuse invalid-arguments"; return 1
      let limit := PresetReport.maxBytes
      let bytes ← readRequest input limit
      if bytes.size > limit then
        IO.println "refuse limits.exceeded"
        return 1
      match PresetReport.check (op == "verify-preset-tally") pin code preset bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "check-policy-preset" then
      let some (pin, closes) := (do
        let ["test", hex, seconds] := rest | none
        let pin ← canonicalDigest hex
        guard (seconds.utf8ByteSize ≤ 20)
        let closes := (← seconds.toNat?).toUInt64
        guard (toString closes == seconds)
        return (pin, closes))
        | IO.println "refuse invalid-arguments"; return 1
      match presetReport pin closes (← readRequest input (8 + 2 * PolicyPreset.maxBytes)) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "decode-log-entry" then
      unless rest.isEmpty do
        IO.println "refuse invalid-arguments"
        return 1
      match EntryCodec.decode (← readRequest input Log.maxEntryBytes) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "check-count-stream" || op == "recording-stream" || op == "proposal-stream" then
      let some (pin, code) := (do
        let ["test", d, e] := rest | none
        return (← digest d, ← digest e))
        | IO.println "refuse invalid-arguments"; return 1
      if op == "proposal-stream" then
        return ← RecordingStream.propose input (← IO.getStdout) pin code
      if op == "recording-stream" then
        return ← RecordingStream.run input (← IO.getStdout) pin code
      return ← CountStream.run input (← IO.getStdout) pin code
    if op == "prepare-schedule-extension" || op == "assemble-schedule-extension" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest (.scheduleDraft (op == "assemble-schedule-extension"))
    if op == "propose-schedule" || op == "check-schedule" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest (.scheduleAppend (op == "propose-schedule"))
    if op == "verify-window" || op == "review-schedule" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest (if op == "review-schedule" then .scheduleReview else .window)
    if op == "prepare-roster-approval" || op == "verify-roster-approval" then
      let ["test"] := rest
        | IO.println "refuse invalid-arguments"; return 1
      let checking := op == "verify-roster-approval"
      let raw ← readRequest input (RosterApproval.limit checking)
      match RosterApproval.run checking raw with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "clock-decision" then
      let ["test"] := rest
        | IO.println "refuse invalid-arguments"; return 1
      match ClockCommand.decideTime (← readRequest input ClockCommand.limit) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "office-approval" then return ← ObserverApprovalCommand.command input rest
    if op == "observer-handoff" then return ← ObserverHistoryCommand.run input rest
    if op == "verify-observer-approval" then
      return ← verify input rest .observerApproval
    if op == "verify-observer-history" || op == "assess-observer-history" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest (if op == "assess-observer-history" then .observerRecency else .observerHistory)
    if op == "check-approved-roster" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest .approvedRoster
    if op == "check-device-assignment" then
      let ["test", _, _] := rest
        | IO.println "refuse invalid-arguments"; return 1
      return ← verify input rest .deviceAssignment
    if op == "device-signing-input" then
      let ["test", pin] := rest
        | IO.println "refuse invalid-arguments"; return 1
      match SigningInput.device pin (← readRequest input SigningInput.deviceLimit) with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "signing-input" then
      let ["test", kind, role, pin] := rest
        | IO.println "refuse invalid-arguments"; return 1
      match SigningInput.request kind role pin with
      | .error reason => IO.println ("refuse " ++ reason); return 1
      | .ok r =>
        match SigningInput.check r (← readRequest input r.limit) with
        | .ok message => IO.println message; return 0
        | .error reason => IO.println ("refuse " ++ reason); return 1
    let enrollment : Option SafeVote.Format2.TestEnrollment.Op := match op with
      | "prepare-enrollment" => some .prepare
      | "verify-enrollment" => some .verify
      | "check-enrollment" => some .check
      | "verify-enrollment-part" => some .part
      | _ => none
    if let some step := enrollment then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let bytes ← readRequest input (SafeVote.Format2.TestEnrollment.limit step)
      match SafeVote.Format2.TestEnrollment.check step bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    if op == "prepare-checkpoint" || op == "finish-checkpoint" || op == "verify-checkpoint-part" then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let part := op == "verify-checkpoint-part"
      let bytes ← readRequest input (if part then TestCheckpoint.partLimit else TestCheckpoint.maxBytes)
      let result := if part then TestCheckpoint.checkPart bytes
        else TestCheckpoint.check (op == "finish-checkpoint") bytes
      match result with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
    let setup := match op with
      | "prepare-test" => some (SetupCommand.check .prepare)
      | "review-test" => some (SetupCommand.check .review)
      | "prepare-open-test" => some (SetupCommand.checkOpen .prepare)
      | "review-open-test" => some (SetupCommand.checkOpen .review)
      | _ => none
    if let some check := setup then
      if rest != ["test"] then
        IO.println "refuse invalid-arguments"
        return 1
      let bytes ← readRequest input SafeVote.Format2.SetupCommand.maxBytes
      match check 0 .empty .empty bytes with
      | .ok message => IO.println message; return 0
      | .error reason => IO.println ("refuse " ++ reason); return 1
  if let "propose-open-test" :: rest := args then return ← verify input rest (.openSetup .propose)
  if let "finish-open-test" :: rest := args then return ← verify input rest (.openSetup .finish)
  if let "verify-open-admissions" :: rest := args then return ← verify input rest .openAdmissions
  if let "verify-open-store-head" :: rest := args then return ← verify input rest .openStoreHead
  if let "locate-open-recording" :: rest := args then return ← verify input rest .openLocate
  if let "verify-open-admission-prefix" :: rest := args then return ← verify input rest .openPrefix
  if let "propose-test" :: rest := args then return ← verify input rest (.setup .propose)
  if let "finish-test" :: rest := args then return ← verify input rest (.setup .finish)
  if let "prepare-record" :: rest := args then return ← verify input rest (.record .prepare)
  if let "attach-record" :: rest := args then return ← verify input rest (.record .attach)
  if let "check-count-key" :: rest := args then return ← verify input rest .countKey
  if let "check-signed-row" :: rest := args then return ← verify input rest (.record .compare)
  if let "checkpoint-roster" :: rest := args then return ← verify input rest (.close .witnessRoster)
  if let "prepare-enrolled-voting-close" :: rest := args then return ← verify input rest (.close .enrolledVoting)
  if let "prepare-enrolled-canvass-close" :: rest := args then return ← verify input rest (.close .enrolledCanvass)
  if let "prepare-open-voting-close" :: rest := args then return ← verify input rest (.close .openVoting)
  if let "prepare-open-canvass-close" :: rest := args then return ← verify input rest (.close .openCanvass)
  if let "propose-open-close" :: rest := args then return ← verify input rest (.close .openPropose)
  if let "check-open-close" :: rest := args then return ← verify input rest (.close .openConfirm)
  if let "prepare-voting-close" :: rest := args then return ← verify input rest (.close .voting)
  if let "prepare-canvass-close" :: rest := args then return ← verify input rest (.close .canvass)
  if let "propose-close" :: rest := args then return ← verify input rest (.close .propose)
  if let "check-close" :: rest := args then return ← verify input rest (.close .confirm)
  if let "check-open-sum-prefix" :: rest := args then return ← verify input rest (.close .openSumPrefix)
  if let "check-count-prefix" :: rest := args then return ← verify input rest (.close .countPrefix)
  if let "propose-count" :: rest := args then return ← verify input rest (.close .proposeCount)
  if let "check-count" :: rest := args then return ← verify input rest (.close .confirmCount)
  if let "prepare-open-sum" :: rest := args then return ← verify input rest (.openSum .prepare)
  if let "finish-open-sum" :: rest := args then return ← verify input rest (.openSum .finish)
  if let "rehearse-open-sum" :: rest := args then return ← verify input rest (.openSum .rehearse)
  if let "prepare-sum" :: rest := args then return ← verify input rest (.sum .prepare)
  if let "finish-sum" :: rest := args then return ← verify input rest (.sum .finish)
  if let "rehearse-sum" :: rest := args then return ← verify input rest (.sum .rehearse)
  if let "check-reserved-reissue" :: rest := args then return ← verify input rest .reservedReissue
  if let "propose-reissue" :: rest := args then return ← verify input rest (.reissue true)
  if let "check-reissue" :: rest := args then return ← verify input rest (.reissue false)
  if let "check-pending" :: rest := args then return ← verify input rest .pending
  if let "check-pending-pair" :: rest := args then return ← verify input rest .pendingPair
  if let "propose-open-recording" :: rest := args then return ← verify input rest .openProposal
  if let "check-open-recording" :: rest := args then return ← verify input rest .openAppend
  if let "check-recording" :: rest := args then return ← verify input rest .appendBallot
  if let "locate-recording" :: rest := args then return ← verify input rest .locateRecording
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
  if let "verify-held-close" :: rest := args then
    match rest with
    | [mode, pin, code, "voting"] => return ← verify input [mode,pin,code] (.heldClose false)
    | [mode, pin, code, "canvass"] => return ← verify input [mode,pin,code] (.heldClose true)
    | _ => IO.println "refuse invalid-arguments"; return 1
  if let "verify-agreement-report" :: rest := args then return ← verify input rest .agreementReport
  if let "verify-amended-agreement-report" :: rest := args then return ← verify input rest .amendedAgreementReport
  if let "verify-agreement" :: rest := args then return ← verify input rest .agreement
  if let "verify-amended-agreement" :: rest := args then return ← verify input rest .amendedAgreement
  if let "verify-receipt-lookup" :: rest := args then return ← verify input rest .receiptLookup
  if let "verify-open-receipt" :: rest := args then return ← verify input rest .openReceipt
  if let "verify-admission-receipt" :: rest := args then return ← verify input rest .admissionReceipt
  if let "observer-continuity" :: rest := args then return ← verify input rest .observerContinuity
  if let "verify-amended-receipt" :: rest := args then return ← verify input rest .amendedReceipt
  if let "verify-amended-tally" :: rest := args then return ← verify input rest .amendedTally
  if let "review-canvass-rules" :: rest := args then return ← verify input rest .canvassRules
  if let "verify-amended-canvass" :: rest := args then return ← verify input rest .amendedCanvass
  if let "verify-admission-prefix" :: rest := args then return ← verify input rest .admissionPrefix
  if let "check-opening-start" :: rest := args then return ← verify input rest .openingStart
  if let "verify-opening" :: rest := args then return ← verify input rest .opening
  if let "verify-affidavit" :: rest := args then return ← verify input rest .affidavit
  if let "verify-admissions" :: rest := args then return ← verify input rest .admissions
  if let "verify-amended-ballot" :: rest := args then return ← verify input rest .amendedBallot
  if let "verify-definition" :: rest := args then return ← verify input rest .definition
  if let "verify-retention" :: rest := args then return ← verify input rest .retention
  if let "verify-operation" :: rest := args then return ← verify input rest .operation
  if let "verify-disposition" :: rest := args then return ← verify input rest .disposition
  if let "rehearse-open-unit" :: rest := args then return ← verify input rest .openUnit
  if let "prepare-open-count" :: rest := args then return ← verify input rest .openCount
  if let "verify-open-tally" :: rest := args then return ← verify input rest .openTally
  if let "verify-tally" :: rest := args then return ← verify input rest .tally
  IO.println "refuse invalid-arguments"
  return 1

end SafeVote.Format2.Command
