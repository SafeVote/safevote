import SafeVote.Format2.RecipientFinal

/-! Public three-of-five vector. The synthetic opener recognizes exact mock
    requests and returns a public test evaluation. It performs no decryption. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def roster := [1,2,3,4,5]

private def evaluation (i j : Nat) := i + 2 + i*j + (i+4)*j*j

private def envelope (i j : Nat) : Bytes :=
  ⟨#[i.toUInt8,j.toUInt8] ++ Array.replicate 1711 0x2a⟩

private def opener (hd : Digest) (j : Nat) : OpenedShare.Opener := fun r => do
  guard (r.transportPub == (⟨Array.replicate 1665 (0xa0 + j.toUInt8)⟩ : Bytes) && r.aad.isEmpty)
  let i ← roster.find? fun i =>
    i != j && r.info == OpenedShare.info hd i.toUInt64 j.toUInt64 && r.wrapped == envelope i j
  return scalar (evaluation i j)

-- Route by the verified public directions, independently of the pair enumerator.
private def incoming (commits : List CeremonyCommit.Evidence) (shares : List CeremonyShare.Evidence)
    (j : Nat) : Check (List RecipientShares.Delivery) := do
  let mut batch := []
  for s in shares do
    let [.uint sender, .uint recipient] := s.entry.publicFields | throw "missing share direction"
    if recipient.toNat == j then
      let some c := commits[sender.toNat - 1]? | throw "missing sender"
      batch := ⟨c, s, envelope sender.toNat j⟩ :: batch
  return batch.reverse

private def checked {α} (r : Check α) : IO α := IO.ofExcept r

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-five.txt"
  let some (raw :: pin :: record :: hash :: rest) :=
    lines.toList.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid public fixture")
  let (entries, rest) := rest.splitAt 30
  let (bodies, alternatives) := rest.splitAt 30
  let digest := ContestProof.digest raw
  unless digest.val == pin do throw (IO.userError "wrong definition pin")
  let d ← checked (Definition.read ⟨1,2,2,1,0,17,false⟩ .test digest raw)
  let a := d.election.authorities
  unless a.threshold == 3 && a.guardians.map (·.index.toNat) == roster do
    throw (IO.userError "expected three of five guardians")
  let rows := entries.map fun raw => RollPrefix.Row.mk raw none
  let budget : Ceremony.Budget := ⟨30,15⟩
  let result ← checked (Ceremony.replay d budget rows bodies)
  unless result.entries == entries && result.guardianRecord.val == record &&
      result.digest.val == hash && result.keys.joint == power g 25 &&
      result.keys.shares == [75,195,385,645,975].map (power g) do
    throw (IO.userError "unexpected public transcript or derived keys")

  let hd := ElectionContext.definition digest
  let exchange := (rows.zip bodies).take 25
  let decoded ← checked (entries.mapM (LogEntry.decode ⟨16,Log.maxEntryBytes⟩))
  let (first, rest) := (decoded.zip bodies).splitAt 5
  let (middle, finals) := rest.splitAt 20
  let commits := first.map fun (e,b) => CeremonyCommit.Evidence.mk e b
  let shares := middle.map fun (e,b) => CeremonyShare.Evidence.mk e b
  for j in roster, own in commits, (entry, body) in finals do
    let recipient ← checked (CeremonyCommit.verify 1 digest a j.toUInt64 own)
    let deliveries ← checked (incoming commits shares j)
    let batch ← checked (RecipientShares.verify d recipient deliveries (opener hd j))
    unless batch.receipts.map (·.sender.toNat) == roster.erase j do
      throw (IO.userError s!"wrong deliveries for guardian {j}")
    let combined := (roster.map fun i => evaluation i j).sum
    let ready ← checked (RecipientFinal.prepare d batch result.guardianRecord exchange
      budget (scalar combined))
    let signed ← checked (CeremonyFinal.bind 1 hd entry body)
    unless ready.message == CeremonyFinal.signingInput 1 hd signed do
      throw (IO.userError s!"guardian {j} prepared the wrong final message")

  let [f5,bf5,wrongKey,bWrongKey,short,bShort] := alternatives
    | throw (IO.userError "expected three signed alternatives")
  let refuse := fun (i : Nat) entry body (expected : String) => do
    match Ceremony.replay d budget (rows.set i ⟨entry,none⟩) (bodies.set i body) with
    | .ok _ => throw (IO.userError s!"expected {expected}")
    | .error e => unless e == expected do throw (IO.userError s!"expected {expected}, got {e}")
  refuse 29 f5 bf5 "ceremony.incomplete"
  refuse 0 wrongKey bWrongKey "ceremony.signature"
  refuse 0 short bShort "proof.guardian"
  IO.println "Three-of-five replay, twenty openings and all five final messages passed."
