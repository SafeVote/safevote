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

def main : IO Unit := do
  let data ← IO.Process.run {cmd := "node", args := #["tests/check-report-vectors.ts"]}
  let fields ← (data.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture encoding")
    pure raw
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
