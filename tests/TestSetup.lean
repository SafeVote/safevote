import SafeVote.Format2.SetupCommand
import SafeVote.Format2.TallyWire

/-! Use a signed historical vector only as an independent known answer.
    Derive every statement from the public definition and four voter keys,
    then supply only the existing signatures and the witnessed note. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Cbor

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def signatures (body : Bytes) : IO (List Bytes) := do
  let .ok (.array fields) := Cbor.decode ⟨16,headerLimit⟩ body
    | throw (IO.userError "bad fixture body")
  match fields.getLast? with
  | some (.bytes sig) => return [sig]
  | some (.array [.bytes a,.bytes b]) => return [a,b]
  | _ => throw (IO.userError "bad fixture signature")

private def number (n : Nat) : Digest := ⟨scalar n,fixed_size 32 n⟩

private def roster : TestSetup.Roster :=
  ⟨number 54,⟨number 1234,.of "west"⟩,⟨number 1235,.of "west"⟩,⟨number 1236,.of "east"⟩⟩

private def frame (b : Bytes) := fixed 4 b.size ++ b

private def scheduled (start stop pub archive : Nat) : Bytes :=
  (ByteArray.empty.push 1) ++ fixed 8 start ++ fixed 8 stop ++ fixed 8 pub ++ fixed 8 archive

private def withTestRp (raw : Bytes) : IO Bytes := do
  let .ok (.array fields) := Cbor.decode ⟨16,Authorities.maxBytes⟩ raw
    | throw (IO.userError "bad fixture definition")
  let some (Value.array policy) := fields[11]? | throw (IO.userError "missing policy")
  let allowed := Value.array [.text "voter-hybrid",.text "webauthn-es256"]
  -- SHA-256 of the canonical policy for vote.example.test, computed independently.
  let ref := "urn:safevote:ballot-rp:v1:sha256:" ++
    "c4b4b1ed6a92a46407ea2d85049794adf50cd00a319acec92380b416714a0a6e"
  let marked := (fields.set 11 (.array (policy.set 8 allowed))).set 12
    (.array [.array [.text "other",.text ref]])
  return Cbor.encode (.array marked)

private def checkSchedule (voters : List Bytes) : IO Unit := do
  -- The library rehearsal was generated with the manual setup encoder.
  let (raw,_,_) ← unwrap (TallyWire.read (← IO.FS.readBinFile "examples/sv2/rehearsal/record.svt"))
  let title := "Cedar County library vote"
  let question := "Should the library open on Sundays?"
  let .ok (.array fields) := Cbor.decode ⟨16,Authorities.maxBytes⟩ raw
    | throw (IO.userError "bad fixture definition")
  let some (Value.array metadata) := fields[4]? | throw (IO.userError "missing metadata")
  let some (Value.array policy) := fields[11]? | throw (IO.userError "missing policy")
  let some block := fields[10]? | throw (IO.userError "missing authorities")
  let .ok a := Authorities.codec.dec block | throw (IO.userError "bad authorities")
  let [w] := a.witnesses | throw (IO.userError "bad witnesses")
  let [c] := a.canvass | throw (IO.userError "bad canvass")
  let [east,west] := a.guardians | throw (IO.userError "bad guardians")
  let keys := [a.issuer.key.pub,a.issuer.recordKey.pub,a.reviewer.key.pub,a.reviewer.recordKey.pub,
    a.intake.key.pub,w.key.pub,w.recordKey.pub,c.key.pub,c.recordKey.pub,
    east.key.pub,east.recordKey.pub,west.key.pub,west.recordKey.pub]
  unless (← unwrap (TestDefinition.encode title question none keys)) == raw do
    throw (IO.userError "manual definition changed")
  let labels := frame title.toUTF8 ++ frame question.toUTF8
  let tail := ([scalar 54,scalar 1234,"west".toUTF8,scalar 1235,"west".toUTF8,
    scalar 1236,"east".toUTF8] ++ keys ++ voters).foldl (fun b x => b ++ frame x) ByteArray.empty
  let review := SetupCommand.check .review 0 .empty .empty
  let proposal := fun times => review (labels ++ frame times ++ tail)
  let manual ← unwrap (Lean.Json.parse (← unwrap (proposal ⟨#[0]⟩)))
  unless manual.getObjValD "definition" == .str (Hash.Sha256.Hex.encode (sha raw)) do
    throw (IO.userError "manual review changed")
  let checkMixed := fun (schedule : Option TestDefinition.Schedule) (mode raw : Bytes)
      (legacy : Lean.Json) => do
    let expected ← withTestRp raw
    unless (← unwrap (TestDefinition.encode title question schedule keys .mixedTest)) == expected do
      throw (IO.userError "mixed definition bytes")
    let result ← unwrap (Lean.Json.parse (← unwrap (proposal mode)))
    unless result.getObjValD "definition" == .str (Hash.Sha256.Hex.encode (sha expected)) &&
        result.getObjValD "definition" != legacy.getObjValD "definition" &&
        result.getObjValD "roll" == legacy.getObjValD "roll" &&
        result.getObjValD "election" != legacy.getObjValD "election" do
      throw (IO.userError "mixed definition, roll or election code")
    if schedule.isNone then
      let plan ← unwrap (TestSetup.prepare roster expected voters)
      let handles := [scalar 1234,scalar 1235,scalar 1236,scalar 1234]
      let credentials := voters.map fun k => Cbor.encode (.array [.text "voter-hybrid",.bytes k,.array []])
      unless plan.voters == handles.zip credentials &&
          result.getObjValD "election" == .str (Hash.Sha256.Hex.encode plan.code.val) do
        throw (IO.userError "mixed setup changed an enrollment or the election code")
  checkMixed none ⟨#[0x80]⟩ raw manual
  -- Change only the four times and the date label in the independent fixture.
  -- Exercise the earliest scheduled opening, equal retention deadlines and the exact upper bound.
  for (start,stop,pub,archive) in [(21,22,22,22),(4294967297,4294967300,4294967310,9007199254740991)] do
    let dated := ((metadata.set 3 (.text "unspecified")).set 4 (.uint start.toUInt64)).set 5
      (.uint stop.toUInt64)
    let settings := policy.set 10 (.array [.uint pub.toUInt64,.uint archive.toUInt64])
    let expected := Cbor.encode (.array ((fields.set 4 (.array dated)).set 11 (.array settings)))
    let result ← unwrap (Lean.Json.parse (← unwrap (proposal (scheduled start stop pub archive))))
    unless result.getObjValD "definition" == .str (Hash.Sha256.Hex.encode (sha expected)) &&
        result.getObjValD "election" != manual.getObjValD "election" do
      throw (IO.userError "scheduled definition or election code")
    let schedule : TestDefinition.Schedule := ⟨start.toUInt64, stop.toUInt64, pub.toUInt64, archive.toUInt64⟩
    checkMixed (some schedule) ((scheduled start stop pub archive).set! 0 0x81) expected result
  refused (review (labels ++ tail)) "invalid-wire"
  for bad in [ByteArray.empty,⟨#[1]⟩,⟨#[2]⟩,fixed 33 0,fixed 32 1,
      (ByteArray.empty.push 2) ++ fixed 32 0, ⟨#[0x81]⟩, ⟨#[0x82]⟩, ⟨#[0x80,0]⟩,
      (ByteArray.empty.push 0x80) ++ fixed 32 0, (ByteArray.empty.push 0x81) ++ fixed 31 0,
      (ByteArray.empty.push 0xff) ++ fixed 32 0] do
    refused (proposal bad) "invalid-wire"
  refused (proposal (fixed 34 0)) "limits.exceeded"
  refused (proposal ((ByteArray.empty.push 0x81) ++ fixed 33 0)) "limits.exceeded"
  for bad in [scheduled 20 21 22 23, scheduled 21 21 22 23, scheduled 22 21 22 23,
      scheduled 21 23 22 24, scheduled 21 22 24 23, scheduled 21 22 23 9007199254740992,
      scheduled 21 22 23 18446744073709551615] do
    refused (proposal bad) "definition.invalid"
    refused (proposal (bad.set! 0 0x81)) "definition.invalid"

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/practice-reissue.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let [pin,code,handle,oldKey,newKey,before,after] := fields
    | throw (IO.userError "bad fixture size")
  let x ← unwrap (AdmissionWire.read before)
  let y ← unwrap (AdmissionWire.read after)
  let some ⟨_,some (amendment,_)⟩ := y.rows.getLast? | throw (IO.userError "missing reissue")
  let keys ← (x.roll.map Prod.snd ++ [newKey]).mapM fun body => do
    let .ok c := Credential.codec.decode ⟨16,headerLimit⟩ body
      | throw (IO.userError "bad credential")
    pure c.pub.val
  let raw := x.rules.locked
  let p ← unwrap (TestSetup.prepare roster raw keys)
  checkSchedule keys
  let some note := Log.readNote x.rules.note | throw (IO.userError "bad note")
  let sigs := (← (x.rules.ceremony ++ [x.rules.lock,amendment]).mapM signatures).flatten
  unless p.pin.val == pin && p.code.val == code && p.voters.head? == some (handle,oldKey) &&
      p.voters.getLast? == some (handle,newKey) && p.requests.map (·.role) ==
        ["east-row","west-row","east-row","west-row","east-record","west-record",
         "issuer-record","reviewer-record","issuer-row","reviewer-row"] do
    throw (IO.userError "wrong setup pins, voter or signing order")
  unless (← unwrap (TestSetup.reissue p sigs)) == amendment &&
      (← unwrap (TestSetup.checkpoint p sigs)) == note.text &&
      (← unwrap (TestSetup.finish p sigs x.rules.note)) == before do
    throw (IO.userError "wrong setup output")
  refused (TestSetup.prepare roster raw keys.tail) "invalid-wire"
  refused (TestSetup.prepare roster raw (keys.take 3 ++ keys.take 1)) "credential.type"
  for key in [Credential.mlKey keys[0]! ++ Credential.ecKey keys[3]!,
      Credential.mlKey keys[3]! ++ Credential.ecKey keys[0]!] do
    refused (TestSetup.prepare roster raw (keys.set 3 key)) "credential.type"
  refused (TestSetup.checkpoint p sigs.tail) "encoding.shape"
  refused (TestSetup.checkpoint p (sigs.set 0 sigs[1]!)) "ceremony.signature"
  refused (TestSetup.checkpoint p (sigs.set 6 sigs[7]!)) "lock.signature"
  refused (TestSetup.reissue p (sigs.set 8 sigs[9]!)) "amend.signature"
  refused (TestSetup.finish p sigs y.rules.note) "log.checkpoint"
  let some intake := Log.printNote {note with
      lines := note.lines.filter fun line => line.name == "log.example/lock".toUTF8}
    | throw (IO.userError "missing intake signature")
  refused (TestSetup.finish p sigs intake) "log.cosignature"
  IO.println "Rebuilt the exact witnessed synthetic roll, ceremony, lock and separate replacement."
