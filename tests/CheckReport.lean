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

/-- Public fields from check-report-vectors.ts --fixed-vectors. The fourth
    base64 line encodes the zero-based position as four big-endian bytes. -/
private def retained : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/check-report.txt"
  let [definition, pin, code, position, wire, body] ← lines.toList.mapM readField
    | throw (IO.userError "invalid retained check-report fixture")
  let hex := Hash.Sha256.Hex.encode
  unless position == fixed 4 0 &&
      hex pin == "074b884093d04bdcde6a915be2a5c1d6e1a03306c5852ac9c0165f909dd181c2" &&
      hex code == "dae458d29925f383969a57b5266fd24389b452bcf8e4ebafa1b21abe44198365" do
    throw (IO.userError "check-report election or position changed")
  let d ← checked (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) definition)
  let code ← digest code
  let report ← checked (CheckReport.verifyAt d code [wire] (num position) body)
  let [.bytes subject, .text "draft-mismatch"] := report.entry.publicFields
    | throw (IO.userError "check-report public fields changed")
  unless hex (sha wire) == "0873ff008b48ff4443c5635e0f339345251069d79bcffff488b851d059c69f10" &&
      hex (sha body) == "5e02585e83a7256a47258ac5102fbf15b56b48282385948bef41e51a4c68daee" &&
      hex report.entry.id.val == "e49a93a8b29f6b65c6d4f4ec12980081ee874f8f983f0a8251da7efc64791350" &&
      sha (CheckReport.message code report.body) == report.entry.id.val &&
      subject == ⟨Array.replicate 32 4⟩ && report.body.checkpoint.isNone &&
      report.body.time == 1800000010 && CheckReport.codec.encode report.body == body &&
      LogEntry.codec.encode report.entry == wire do throw (IO.userError "retained check-report changed")

def main (args : List String) : IO Unit := do
  let seeded := args == ["--fixed-vectors"]
  unless seeded || args.isEmpty do throw (IO.userError "expected --fixed-vectors or no arguments")
  retained
  let command := #["tests/check-report-vectors.ts"] ++ (if seeded then #["--fixed-all"] else #[])
  let data ← IO.Process.run {cmd := "node", args := command}
  if seeded then
    unless Hash.Sha256.Hex.encode (sha data.toUTF8) ==
        "718d9b52d5cc11b6a2ee5ec09258de3e60c17512394cade42b578f3b409ab001" do
      throw (IO.userError "seeded check-report fields changed")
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
