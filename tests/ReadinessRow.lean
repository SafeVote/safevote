import SafeVote.Format2.ReadinessQuorum

/-! A retained signed readiness row, followed by a fresh two-of-three ceremony
    and readiness statements from the
    same guardians. The independent generator supplies a synthetic roll head,
    public test polynomial 12 + 6x and proofs. No signing key leaves Node. -/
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

private def pairs : List Bytes → IO ReadinessQuorum.Rows
  | [] => pure []
  | raw :: body :: rest => do
    let entry ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw)
    return (entry,body) :: (← pairs rest)
  | [_] => throw (IO.userError "missing readiness body")

/-- Guardian 1's signed statement from the retained witnessed opening. The entry
    and body occupy base64 fields 15 and 24 (zero-based) in the public fixture. -/
private def retained : IO Unit := do
  let fields ← (← IO.FS.lines "tests/fixtures/witnessed-opening.txt").mapM read
  unless fields.size == 29 do throw (IO.userError "wrong witnessed opening fixture size")
  let d ← unwrap (Definition.read Definition.profileCaps .test (← digest fields[1]!) fields[0]!)
  let code ← digest fields[2]!
  let rows := (fields.extract 8 14).toList.map fun raw => RollPrefix.Row.mk raw none
  let ceremony ← unwrap (Ceremony.replay d ⟨6,4⟩ rows (fields.extract 18 24).toList)
  let raw := fields[15]!
  let body := fields[24]!
  let e ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw)
  let verified ← unwrap (ReadinessRow.verify d.election.authorities 1 code ceremony.keys e body)
  let hex := Hash.Sha256.Hex.encode
  unless raw.size == 83 && body.size == 3994 &&
      hex (sha raw) == "8b6d262b7f148d11e0a6be382b44d4c8d390f494e8716f49137681ede64ccdbf" &&
      hex (sha body) == "0b8176d0e4409bd976f2777e2efe6a4d85d904f4d8b489d2128581758d19ac7c" &&
      hex (sha (ReadinessRow.signingInput 1 code verified.body)) ==
        "676b3f8a5324aef6ce96c560f927c4bc88f5dfe8c65adc081ca9c12b585cf3b3" &&
      hex (Cbor.encode (.array e.publicFields)) == "8101" && ReadinessRow.codec.encode verified.body == body do
    throw (IO.userError "retained readiness row differs from its wire reference")

def main (args : List String) : IO Unit := do
  retained
  if args == ["--retained"] then return
  let vectors ← IO.Process.run {cmd := "node", args := #["tests/generate-ceremony.ts","--readiness"]}
  let raw :: pin :: record :: hash :: rest ← (vectors.trimAscii.toString.splitOn "\n").mapM read
    | throw (IO.userError "missing ceremony")
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  let a := d.election.authorities
  let (entries, tail) := rest.splitAt 12
  let (bodies, evidence) := tail.splitAt 12
  let roll :: expected :: rows := evidence | throw (IO.userError "missing election context")
  let rollHead ← digest roll
  let code ← digest expected
  let [one,two,three,again,wrongSigner,wrongShare,wrongBase,zero,four] ← pairs rows
    | throw (IO.userError "wrong readiness fixture size")

  -- Nonconsecutive members in reverse order meet the signed threshold.
  let replay := ReadinessQuorum.verify d ⟨12,6⟩ (entries.map fun e => ⟨e,none⟩) bodies
  let result ← unwrap (replay rollHead code [three,one])
  let keys := result.ceremony.keys
  unless result.ceremony.guardianRecord.val == record && result.ceremony.digest.val == hash &&
      keys.shares == [power g 18,power g 24,power g 30] && result.checked.indices == [3,1] &&
      result.checked.quorum do throw (IO.userError "wrong readiness quorum or ceremony")
  refused (replay code code [three,one]) "lock.code"
  refused (replay rollHead rollHead []) "lock.code"

  let check := ReadinessQuorum.verifyRows a code keys
  let empty ← unwrap (check [])
  let single ← unwrap (check [two])
  let all ← unwrap (check [one,two,three])
  unless empty.indices == [] && !empty.quorum && single.indices == [2] && !single.quorum &&
      all.indices == [1,2,3] && all.quorum do throw (IO.userError "wrong threshold")
  let higher ← unwrap (ReadinessQuorum.verifyRows {a with threshold := 3} code keys [one,two])
  unless !higher.quorum do throw (IO.userError "threshold ignored")
  refused (check [one,one]) "proof.ready"
  refused (check [one,two,again]) "proof.ready"
  refused (check [one,two,three,again]) "limits.exceeded"
  -- Reaching the threshold must not skip checking the last row.
  refused (check [two,three,wrongSigner]) "row.signature"
  refused (check [two,three,wrongShare]) "proof.ready"

  let verify := ReadinessRow.verify a 1 code keys
  let (e,b) := one
  let first ← unwrap (verify e b)
  let second ← unwrap (verify again.1 again.2)
  unless first.body.index == 1 && first.guardian.index == 1 &&
      ReadinessRow.codec.encode first.body == b && first.body.factor.val == second.body.factor.val &&
      e.id != again.1.id && e.id == wrongSigner.1.id do
    throw (IO.userError "wrong repeated guardian statement")
  for (entry,body) in [wrongSigner,zero,four] do
    refused (verify entry body) "row.signature"
  refused (verify wrongShare.1 wrongShare.2) "proof.ready"
  let alt ← unwrap (ReadinessRow.bind 1 code wrongBase.1 wrongBase.2)
  let _ ← unwrap (Readiness.verify code keys 1 (point g) alt.factor.val alt.c.val alt.v.val)
  refused (verify wrongBase.1 wrongBase.2) "proof.ready"

  let short ← unwrap (ElectionContext.Keys.read 2 keys.jointBytes (keys.shareBytes.take 2))
  refused (ReadinessQuorum.verifyRows a code short []) "ceremony.incomplete"
  refused (ReadinessRow.verify a 1 code short e b) "ceremony.incomplete"
  refused (ReadinessRow.verify a 1 rollHead keys e b) "row.id"
  refused (verify {e with critical := true} b) "encoding.shape"
  refused (verify {e with version := 2} b) "row.unknown-critical"
  refused (verify {e with rowType := .of "zero-report"} b) "row.unknown-critical"
  refused (verify {e with publicFields := [.uint 2]} b) "row.public"
  refused (verify {e with id := code} b) "row.id"
  refused (verify e two.2) "row.body-digest"
  IO.println "Signed readiness, ceremony binding, distinct guardians and threshold checks passed."
