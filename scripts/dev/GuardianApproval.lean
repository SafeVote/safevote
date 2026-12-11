import SafeVote.Format2.RecipientFinal

/-! Private, two-recipient integer rehearsal. The local holder supplies only its own
    opened share and evaluation. All cryptographic decisions use the test-profile core. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def readField : IO Bytes := do
  let some b := Log.readBase64 (← (← IO.getStdin).getLine).trimAscii.toString.toUTF8
    | throw (IO.userError "invalid field")
  return b

private def readDigest : IO Digest := do
  let b ← readField
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "invalid digest")

private def writeField (b : Bytes) : IO Unit :=
  IO.println (String.fromUTF8! (Log.base64 b))

private def readRow : IO (RollPrefix.Row × Bytes) := do
  return (⟨← readField, none⟩, ← readField)

private def decodeRow (r : RollPrefix.Row × Bytes) : IO (LogEntry × Bytes) := do
  return (← IO.ofExcept (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ r.1.raw), r.2)

def main (args : List String) : IO Unit := do
  let [index] := args | throw (IO.userError "invalid arguments")
  let j : Nat ← match index with
    | "1" => pure 1 | "2" => pure 2 | _ => throw (IO.userError "invalid index")
  let i := 3-j
  let pin ← readDigest
  let reviewed ← readDigest
  let publicKey ← readField
  let d ← IO.ofExcept (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin (← readField))
  let a := d.election.authorities
  unless a.guardians.length == 2 && a.threshold == 2 do throw (IO.userError "wrong roster")
  let some guardian := a.guardians[j-1]? | throw (IO.userError "missing guardian")
  unless guardian.recordKey.pub == publicKey do throw (IO.userError "wrong record key")
  let rows ← (List.range 4).mapM fun _ => readRow
  let [c1,c2,s12,s21] ← rows.mapM decodeRow | throw (IO.userError "missing row")
  let (self,sender,share) := if j == 1 then (c1,c2,s21) else (c2,c1,s12)
  let recipient ← IO.ofExcept (CeremonyCommit.verify 1 pin a j.toUInt64 ⟨self.1,self.2⟩)
  let budget : Ceremony.Budget := ⟨6,4⟩
  let signed ← IO.ofExcept (CeremonyShare.verifyWith 1 pin a recipient.valid i.toUInt64 j.toUInt64 ⟨share.1,share.2⟩)
  let wrapped ← readField
  let exchange ← IO.ofExcept (Ceremony.checkExchange d budget recipient.valid rows)
  unless exchange.guardianRecord pin == reviewed do throw (IO.userError "unreviewed exchange")
  if signed.body.wrappedDigest.val != sha wrapped then
    IO.println "archive-differs"
    return
  let input := (← IO.ofExcept (OpenedShare.prepare recipient signed wrapped)).input
  unless input.aad.isEmpty do throw (IO.userError "unexpected associated data")
  writeField input.transportPub
  writeField input.info
  (← IO.getStdout).flush
  let opened ← readField
  let selfEvaluation ← readField
  unless GuardianProof.validScalar selfEvaluation do throw (IO.userError "invalid evaluation")
  let request := OpenedShare.request recipient i.toUInt64 wrapped
  let opener : OpenedShare.Opener := fun r =>
    if r.transportPub == request.transportPub && r.info == request.info &&
       r.wrapped == wrapped && r.aad.isEmpty then some opened else none
  let delivery : RecipientShares.Delivery := ⟨⟨sender.1,sender.2⟩,⟨share.1,share.2⟩,wrapped⟩
  let batch ← IO.ofExcept (RecipientShares.verify d recipient [delivery] opener)
  let ready ← IO.ofExcept (RecipientFinal.prepare d batch reviewed rows budget
    (scalar ((num selfEvaluation + num opened) % q)))
  writeField ready.message
  (← IO.getStdout).flush
  let sig ← readField
  unless CeremonyFinal.signatureOK publicKey ready.message sig do
    throw (IO.userError "invalid final signature")
  if h : sig.size ≤ headerLimit then
    let body := { ready.body with signature := ⟨sig,h⟩ }
    let raw := CeremonyFinal.codec.encode body
    let entry : LogEntry := ⟨⟨"ceremony-final", by decide⟩,1,true,
      ContestProof.digest ready.message,ContestProof.digest raw,CeremonyFinal.publicFields body⟩
    writeField (LogEntry.codec.encode entry)
    writeField raw
  else throw (IO.userError "oversized signature")
