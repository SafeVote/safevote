import SafeVote.Format2.Ceremony
import SafeVote.Format2.OpenedShare

/-! Recipient-side test of actual HPKE openings against signed, synthetic rows.
    The provider supplies only exact request/reply pairs, no transport private key. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.OpenedShare

private def require {α} : Check α → IO α
  | .ok x => pure x
  | .error e => throw (IO.userError e)

private def commit (entry body : Bytes) : IO CeremonyCommit.Evidence := do
  return ⟨← require (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry), body⟩

private def delivery (entry body : Bytes) : IO CeremonyShare.Evidence := do
  return ⟨← require (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ entry), body⟩

private def supplied (pub info packet pt : Bytes) : Opener := fun r =>
  if r.transportPub == pub && r.info == info && r.aad.isEmpty && r.wrapped == packet
  then some pt else none

private def refused {α} : Check α → IO Unit
  | .error "ceremony.share" => pure ()
  | _ => throw (IO.userError "expected local share refusal")

def main (args : List String) : IO Unit := do
  let stdin ← IO.getStdin
  let read := do
    let some value := Log.readBase64 (← stdin.getLine).trimAscii.toString.toUTF8
      | throw (IO.userError "invalid fixture")
    pure value
  let raw ← read
  let pin ← read
  let pin : Digest ← if h : pin.size = 32 then pure ⟨pin, h⟩ else throw (IO.userError "bad pin")
  let d ← require (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin raw)
  if args == ["replay"] then
    let mut entries := []
    let mut bodies := []
    for _ in [:6] do
      let line ← stdin.getLine
      if line.isEmpty then break
      let some entry := Log.readBase64 line.trimAscii.toString.toUTF8
        | throw (IO.userError "invalid entry")
      let body ← read
      entries := (RollPrefix.Row.mk entry none) :: entries
      bodies := body :: bodies
    unless (← stdin.getLine).isEmpty do throw (IO.userError "unexpected rows")
    let result ← require (Ceremony.replay d ⟨6,4⟩ entries.reverse bodies.reverse)
    IO.println (String.fromUTF8! (Log.base64 result.guardianRecord.val))
    return
  let a := d.election.authorities
  let c1 ← require (CeremonyCommit.verify 1 pin a 1 (← commit (← read) (← read)))
  let c2 ← require (CeremonyCommit.verifyWith 1 pin a c1.valid 2 (← commit (← read) (← read)))
  let check := CeremonyShare.verifyWith 1 pin a c1.valid
  let s12 ← require (check 1 2 (← delivery (← read) (← read)))
  let s21 ← require (check 2 1 (← delivery (← read) (← read)))
  let sBad ← require (check 1 2 (← delivery (← read) (← read)))
  let pub1 ← read; let pub2 ← read
  let info12 ← read; let info21 ← read
  let w12 ← read; let w21 ← read; let wBad ← read
  if args == ["prepare"] then
    if !(← stdin.getLine).isEmpty then throw (IO.userError "extra prepare input")
    refused (prepare c2 s12 w21)
    refused (prepare c2 s12 (w12.extract 1 w12.size))
    let packets := [(← require (prepare c2 s12 w12)).input, (← require (prepare c1 s21 w21)).input,
      (← require (prepare c2 sBad wBad)).input]
    for r in packets do
      if !r.aad.isEmpty then throw (IO.userError "unexpected associated data")
      for field in [r.transportPub, r.info, r.wrapped] do
        IO.println (String.fromUTF8! (Log.base64 field))
    return
  unless args.isEmpty do throw (IO.userError "unexpected arguments")
  let pt12 ← read; let pt21 ← read; let ptBad ← read
  let r12 := supplied pub2 info12 w12 pt12
  let r21 := supplied pub1 info21 w21 pt21
  -- Both correctly addressed HPKE openings satisfy the respective signed polynomial.
  let _ ← require (verify c1 c2 s12 w12 r12)
  let _ ← require (verify c2 c1 s21 w21 r21)
  -- Swapped context, recipient key, or packet cannot satisfy the checked request.
  refused (verify c1 c2 s12 w12 (supplied pub2 info21 w12 pt12))
  refused (verify c2 c1 s21 w21 (supplied pub2 info21 w21 pt21))
  refused (verify c2 c1 s21 w12 r12)
  -- Real HPKE and the correct signed packet digest still require a valid evaluation.
  refused (verify c1 c2 sBad wBad (supplied pub2 info12 wBad ptBad))
  if !(← stdin.getLine).isEmpty then throw (IO.userError "extra fixture data")
  IO.println "Verified both guardian openings."
