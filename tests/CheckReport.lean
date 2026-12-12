import SafeVote.Format2.CheckReport

open SafeVote SafeVote.Profile SafeVote.Format2

private def checked {α} (r : Check α) : IO α := match r with
  | .ok x => pure x
  | .error reason => throw (IO.userError reason)

private def refuses {α} (r : Check α) (wanted : String) : IO Unit := match r with
  | .ok _ => throw (IO.userError s!"expected {wanted}")
  | .error reason => unless reason == wanted do throw (IO.userError s!"expected {wanted}, got {reason}")

private def digest (b : Bytes) : IO Digest := do
  if size : b.size = 32 then return ⟨b,size⟩
  throw (IO.userError "invalid fixture digest")

private def readField (line : String) : IO Bytes := do
  let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture encoding")
  return raw

/-- Retained public fields from check-report-vectors.ts at 325c3f45. The fourth
    base64 line encodes the zero-based position as four big-endian bytes. -/
private def retained : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/check-report.txt"
  let [definition, pin, code, position, wire, body] ← lines.toList.mapM readField
    | throw (IO.userError "invalid retained check-report fixture")
  let hex := Hash.Sha256.Hex.encode
  unless position == fixed 4 0 &&
      hex pin == "cd6a17e2ec82b73ea026e4dffdd6bc85f8cf78ca2577594b2d793f01c19b853f" &&
      hex code == "658157633c761b5c8c91e82cca6af45200a7351d5af522c069e8d41836723db0" do
    throw (IO.userError "check-report election or position changed")
  let d ← checked (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) definition)
  let code ← digest code
  let report ← checked (CheckReport.verifyAt d code [wire] (num position) body)
  let [.bytes subject, .text "draft-mismatch"] := report.entry.publicFields
    | throw (IO.userError "check-report public fields changed")
  unless hex (sha wire) == "d3e8f842bded958cb0a12b0809cad6cb2b7b59e4c91380c312226b642bb0c2b6" &&
      hex (sha body) == "c8233dcf8d262facf8eeb6439d00463eca71801b3a64c92d09758cb6885f7ab0" &&
      hex report.entry.id.val == "e5b18c64b32e54c91226e622de737eb28772f1d6bcfb32e53885b7408d346d7c" &&
      sha (CheckReport.message code report.body) == report.entry.id.val &&
      subject == ⟨Array.replicate 32 4⟩ && report.body.checkpoint.isNone &&
      report.body.time == 1800000010 && CheckReport.codec.encode report.body == body &&
      LogEntry.codec.encode report.entry == wire do throw (IO.userError "retained check-report changed")

def main : IO Unit := do
  retained
  let data ← IO.Process.run {cmd := "node", args := #["tests/check-report-vectors.ts"]}
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM readField
  let [definition,pin,code,subject,checkpoint,draft,draftBody,missing,missingBody,notMine,mineBody,
    damaged,damagedBody,wrongKey,wrongKeyBody,wrongCtx,wrongCtxBody,unknown,unknownBody,
    badDraft,badDraftBody,short,shortBody] := fields | throw (IO.userError "missing check reports")
  let d ← checked (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) definition)
  let code ← digest code
  let notes := [draft,missing,notMine]
  let verify := CheckReport.verifyAt d code
  for (position,body,outcome,ck) in [(0,draftBody,"draft-mismatch",none),
    (1,missingBody,"not-included",some checkpoint), (2,mineBody,"not-mine",some checkpoint)] do
    let report ← checked (verify notes position body)
    unless report.body.subject.val == subject && report.body.outcome.val == outcome &&
      report.body.checkpoint.map Subtype.val == ck && report.body.time == 1800000010 do
      throw (IO.userError "incorrect authenticated report")
  for (entry,body) in [(damaged,damagedBody),(wrongKey,wrongKeyBody),(wrongCtx,wrongCtxBody)] do
    refuses (verify [entry] 0 body) "row.signature"
  for (entry,body) in [(unknown,unknownBody),(badDraft,badDraftBody)] do
    refuses (verify [entry] 0 body) "encoding.shape"
  refuses (verify [short] 0 shortBody) "schema.length"
  refuses (verify notes 3 mineBody) "row.missing"
  refuses (verify notes 1 mineBody) "row.body-digest"
  refuses (CheckReport.verifyAt d (← digest subject) notes 2 mineBody) "row.id"
  let e ← checked (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ notMine)
  let original ← checked (verify notes 2 mineBody)
  let retimed := {original.body with time := original.body.time + 1}
  let rewritten := CheckReport.codec.encode retimed
  let rebound := {e with
    id := ContestProof.digest (CheckReport.message code retimed)
    bodyDigest := ContestProof.digest rewritten}
  refuses (verify [LogEntry.codec.encode rebound] 0 rewritten) "row.signature"
  let altered := fun (entry : LogEntry) => verify [LogEntry.codec.encode entry] 0 mineBody
  refuses (altered {e with publicFields := [.bytes checkpoint,.text "not-mine"]}) "row.public"
  refuses (altered {e with publicFields := [.bytes subject,.text "not-included"]}) "row.public"
  refuses (altered {e with critical := true}) "encoding.shape"
  refuses (altered {e with version := 2}) "encoding.shape"
  refuses (altered {e with rowType := .of "refusal"}) "encoding.shape"
  IO.println "Intake signatures bind all three check-report outcomes, their election and their log entries."
