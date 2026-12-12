import SafeVote.Format2.ZeroReportLog
import SafeVote.Format2.Definition

/-! Replay the retained witnessed election's signed zero report. A separate
    synthetic two-member canvass supplies the scope, prefix and quorum controls. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

private def read (s : String) : IO Bytes := do
  let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
  return b

private def entry (b : Bytes) := unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ b)

private def signer (row record : Bytes) : Authorities.Signer :=
  ⟨⟨.of "mldsa65-p384",row⟩,⟨.of "mldsa65-p384-slh192s",record⟩⟩

/-- The retained canvass report covers eight signed log entries. Its entry
    and body occupy base64 fields 16 and 25 (zero-based) in the public fixture. -/
private def retained : IO Unit := do
  let fields ← (← IO.FS.lines "tests/fixtures/witnessed-opening.txt").mapM read
  unless fields.size == 29 do throw (IO.userError "wrong witnessed opening fixture size")
  let d ← unwrap (Definition.read Definition.profileCaps .test (← digest fields[1]!) fields[0]!)
  let code ← digest fields[2]!
  let raw := fields[16]!
  let body := fields[25]!
  let e ← entry raw
  let verified ← unwrap (ZeroReport.verify d.election.authorities 1 code (fields.extract 8 16).toList e body)
  let hex := Hash.Sha256.Hex.encode
  unless raw.size == 85 && body.size == 3447 &&
      hex (sha raw) == "93555163aa14ddc60dc3fe773973940778c2b52ddced2195e7464be6be44d3ca" &&
      hex (sha body) == "1d6a0e2e1883a0ed129d4350332c8982c650ca511c6a968ae78d3707bf9bbb07" &&
      hex (sha (ZeroReport.signingInput 1 code verified.body)) ==
        "83ca0b3ed599ef1f108d61763d44e6139c97cd8c6d6e3ade8765336ab7080fbe" &&
      hex (Cbor.encode (.array e.publicFields)) == "8108" && ZeroReport.codec.encode verified.body == body do
    throw (IO.userError "retained zero report differs from its wire reference")

def main (args : List String) : IO Unit := do
  retained
  if args == ["--retained"] then return
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
  let fields ← (lines.toList.take 18).mapM read
  let raw :: pin :: election :: _ := fields | throw (IO.userError "missing election")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  let code ← digest election
  let vectors ← IO.Process.run {cmd := "node", args := #["tests/zero-report-vectors.ts"]}
  let [pk,rk,pk',rk',emptyRow,emptyBody,row,body,ballotRow,ballotBody,shortRow,shortBody,
       disguised,hiddenRow,hiddenBody] ←
      (vectors.trimAscii.toString.splitOn "\n").mapM read
    | throw (IO.userError "wrong zero report fixture length")
  let a := {d.election.authorities with
    canvass := [signer pk rk, signer pk' rk'], canvassThreshold := 2}
  let verify := ZeroReport.verify a 1 code
  let entries := fields.drop 9
  let prior := entries.take 7
  let e ← entry row
  let valid ← unwrap (verify prior e body)
  let empty ← unwrap (verify [] (← entry emptyRow) emptyBody)
  unless valid.body.size == 7 && valid.body.root.val == Log.mth prior &&
      ZeroReport.codec.encode valid.body == body && empty.body.size == 0 &&
      empty.body.root.val == Log.mth [] do throw (IO.userError "wrong zero report prefix")

  -- A report may describe an earlier prefix even if a ballot has since
  -- arrived. Neither a later row nor the report itself may be covered.
  let locate := ZeroReport.verifyAt a 1 code
  let earlier ← unwrap (locate (entries ++ [row]) 9 body)
  let start ← unwrap (locate (prior ++ [emptyRow] ++ entries.drop 7) 7 emptyBody)
  let exact ← unwrap (locate (prior ++ [row] ++ entries.drop 7) 7 body)
  unless earlier.size == 7 && earlier.encoded == row && start.size == 0 && exact.size == 7 do
    throw (IO.userError "wrong zero report position")
  refused (locate (prior.take 6 ++ [row]) 6 body) "report.zero"
  refused (locate (row :: entries) 0 body) "report.zero"
  refused (locate (prior ++ [row]) 8 body) "row.missing"
  refused (locate (prior ++ [row]) 7 emptyBody) "row.body-digest"

  -- Independent valid signatures and the exact root isolate the covered
  -- ballot. An amendment follows it, so inspecting only the last row fails.
  let covered ← entry ballotRow
  let b ← unwrap (ZeroReport.bind 1 code covered ballotBody)
  let [(0,u),(1,v)] := b.signatures | throw (IO.userError "missing ballot report signatures")
  let message := ZeroReport.signingInput 1 code b
  let signed := fun key sig => Sig.verify (.composite Sig.Composite.MLDSA65_ECDSA_P384_SHA512)
    key message sig "sv2/mldsa65-p384/zero-report".toUTF8
  unless b.size == 9 && b.root.val == Log.mth entries && signed pk u && signed pk' v &&
      (← entry entries[7]!).rowType.val == "ballot-header" &&
      (← entry entries[8]!).rowType.val == "roll-amend" do
    throw (IO.userError "covered-ballot vector is not independently signed")
  refused (verify entries covered ballotBody) "report.zero"
  refused (verify [disguised] (← entry hiddenRow) hiddenBody) "report.zero"
  let bodyOnly := LogEntry.codec.encode {e with rowType := .of "credential"}
  refused (verify (prior.set 2 bodyOnly) e body) "encoding.shape"
  refused (verify (prior.set 2 .empty) e body) "encoding.truncated"
  refused (verify prior.reverse e body) "report.zero"
  refused (verify prior (← entry shortRow) shortBody) "report.zero"
  refused (verify prior.tail e body) "report.zero"

  -- Signer indices are outside the statement. Rebind the body digest to
  -- reach the quorum check with genuine signatures in the wrong slots.
  let [(0,s),(1,t)] := valid.body.signatures | throw (IO.userError "missing report signatures")
  let check := fun (roster : Authorities.Block) (ss : List (UInt64 × Bytes)) =>
    let pairs := ss.map fun (i,sig) => Cbor.Value.array [.uint i,.bytes sig]
    let bytes := Cbor.encode (.array (ZeroReport.statement valid.body ++ [.array pairs]))
    ZeroReport.verify roster 1 code prior {e with bodyDigest := ContestProof.digest bytes} bytes
  refused (check a []) "encoding.shape"
  refused (check a [(0,s)]) "row.signature"
  refused (check a [(0,s),(0,s)]) "row.signature"
  refused (check a [(1,t),(0,s)]) "row.signature"
  refused (check a [(0,s),(2,t)]) "row.signature"
  refused (check a [(0,t),(1,s)]) "row.signature"
  let one := {a with canvassThreshold := 1}
  let _ ← unwrap (check one [(1,t)])
  refused (check one [(0,s),(1,s)]) "row.signature"
  refused (check {a with canvassThreshold := 3} [(0,s),(1,t)]) "definition.invalid"
  refused (verify prior {e with critical := true} body) "encoding.shape"
  refused (verify prior {e with version := 2} body) "row.unknown-critical"
  refused (verify prior {e with rowType := .of "close-row"} body) "row.unknown-critical"
  refused (verify prior {e with id := code} body) "row.id"
  refused (verify prior {e with publicFields := [.uint 6]} body) "row.public"
  refused (verify prior e emptyBody) "row.body-digest"
  IO.println "Zero reports checked empty and pre-ballot prefixes, covered ballots and canvass signatures."
