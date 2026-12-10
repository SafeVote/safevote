import SafeVote.Format2.TestSetup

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
