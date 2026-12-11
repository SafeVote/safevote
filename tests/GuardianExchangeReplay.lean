import SafeVote.Format2.RecipientFinal

/-! Exhaust the incoming sender subsets for each guardian of the signed
    two-of-three fixture. Synthetic openings use Pᵢ(x) = i+2+i·x. Only
    recipient, sender mask and readiness are written to standard output. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private abbrev SignedRow := LogEntry × Bytes

private def checked {α} (r : Check α) : IO α := IO.ofExcept r

private def refused {α} (r : Check α) (expected : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {expected}")
  | .error e => unless e == expected do throw (IO.userError s!"expected {expected}, got {e}")

private def wrapped (i j : Nat) : Bytes :=
  ⟨#[i.toUInt8,j.toUInt8] ++ Array.replicate 1711 0x2a⟩

private def opener (hd : Digest) (j : Nat) : OpenedShare.Opener := fun r => do
  guard (r.transportPub == (⟨Array.replicate 1665 (0xa0 + j.toUInt8)⟩ : Bytes) && r.aad.isEmpty)
  let i ← [1,2,3].find? fun i =>
    i != j && r.info == OpenedShare.info hd i.toUInt64 j.toUInt64 && r.wrapped == wrapped i j
  return scalar (i + 2 + i*j)

private def present (mask i : Nat) : Bool := mask.testBit (i - 1)

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-three.txt"
  let some (raw :: pin :: record :: hash :: rest) :=
    lines.toList.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid public fixture")
  let (entries, rest) := rest.splitAt 12
  let (bodies, _) := rest.splitAt 12
  let digest := ContestProof.digest raw
  unless digest.val == pin do throw (IO.userError "wrong definition pin")
  let d ← checked (Definition.read ⟨1,2,2,1,0,17,false⟩ .test digest raw)
  let a := d.election.authorities
  unless a.threshold == 2 && a.guardians.length == 3 do throw (IO.userError "wrong roster")
  let rows := entries.map fun raw => RollPrefix.Row.mk raw none
  let budget : Ceremony.Budget := ⟨12,6⟩
  let result ← checked (Ceremony.replay d budget rows bodies)
  unless result.guardianRecord.val == record && result.digest.val == hash do
    throw (IO.userError "wrong signed transcript")
  let hd := ElectionContext.definition digest
  let exchange := (rows.zip bodies).take 9
  let decoded ← checked (entries.mapM (LogEntry.decode ⟨16,Log.maxEntryBytes⟩))
  let [c1,c2,c3,s12,s13,s21,s23,s31,s32,f1,f2,f3] := decoded.zip bodies
    | throw (IO.userError "wrong signed transcript length")
  let commit := fun (r : SignedRow) => CeremonyCommit.Evidence.mk r.1 r.2
  let incoming : List (Nat × SignedRow × SignedRow × List (Nat × SignedRow × SignedRow)) :=
    [(1,c1,f1,[(2,c2,s21),(3,c3,s31)]),
     (2,c2,f2,[(1,c1,s12),(3,c3,s32)]),
     (3,c3,f3,[(1,c1,s13),(2,c2,s23)])]
  for (j,own,final,senders) in incoming do
    let recipient ← checked (CeremonyCommit.verify 1 digest a j.toUInt64 (commit own))
    let statement ← checked (CeremonyFinal.bind 1 hd final.1 final.2)
    let check := RecipientShares.verify d recipient
    let openFor := opener hd j
    let deliveries := senders.map fun (i,c,s) =>
      (i, RecipientShares.Delivery.mk (commit c) ⟨s.1,s.2⟩ (wrapped i j))
    let [first,last] := deliveries.map Prod.snd | throw (IO.userError "missing delivery")
    refused (check [first,first] openFor) "ceremony.incomplete"
    refused (check [first,last] fun r =>
      if r.wrapped == last.wrapped then none else openFor r) "ceremony.share"
    for mask in [:8] do
      if present mask j then continue
      let chosen := deliveries.filterMap fun (i,x) => if present mask i then some x else none
      match check chosen openFor with
      | .error code =>
        unless code == "ceremony.incomplete" && chosen.length < 2 do throw (IO.userError code)
        IO.println s!"{j} {mask} incomplete"
      | .ok batch =>
        let ready ← checked (RecipientFinal.prepare d batch result.guardianRecord exchange
          budget (scalar (12 + 6*j)))
        unless chosen.length == 2 && ready.message == CeremonyFinal.signingInput 1 hd statement do
          throw (IO.userError "prepared message differs from signed final")
        IO.println s!"{j} {mask} ready"
