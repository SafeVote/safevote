import SafeVote.Format2.RecipientFinal

/-! Guardian 2 receives three signed deliveries in the public four-guardian
    fixture. The opener recognizes exact synthetic requests and returns public
    polynomial evaluations. It performs no decryption. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.RecipientShares

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refused {α} (result : Check α) (expected : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {expected}, got success")
  | .error why => unless why == expected do throw (IO.userError s!"expected {expected}, got {why}")

private def wrapped (i j : UInt8) : Bytes :=
  ⟨#[i,j] ++ Array.replicate 1711 0x2a⟩

-- Pᵢ(x) = (i + 2) + i x + (i + 4) x². At x = 2 the expected
-- evaluations for senders 1, 3 and 4 are respectively 25, 39 and 46.
private def openForTwo (hd : Digest) : OpenedShare.Opener := fun r => do
  guard (r.transportPub == (⟨Array.replicate 1665 0xa2⟩ : Bytes) && r.aad.isEmpty)
  let (_, value) ← ([(1,25), (3,39), (4,46)] : List (UInt64 × Nat)).find? fun (i, _) =>
    r.info == OpenedShare.info hd i 2 && r.wrapped == wrapped i.toUInt8 2
  return scalar value

private def commit (row : LogEntry × Bytes) : CeremonyCommit.Evidence := ⟨row.1, row.2⟩

private def delivery (sender share : LogEntry × Bytes) (i j : UInt8) : Delivery :=
  ⟨commit sender, ⟨share.1, share.2⟩, wrapped i j⟩

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-four.txt"
  let raw :: pin :: record :: _ :: rest ← lines.toList.mapM fun line => do
      let some b := Log.readBase64 line.toUTF8 | throw (IO.userError "invalid fixture encoding")
      pure b
    | throw (IO.userError "missing definition or digests")
  let pin : Digest ← if h : pin.size = 32 then pure ⟨pin,h⟩ else throw (IO.userError "bad pin")
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin raw)
  let a := d.election.authorities
  unless a.threshold == 3 && a.guardians.length == 4 do throw (IO.userError "wrong roster")
  let (entries, tail) := rest.splitAt 20
  let (bodies, extra) := tail.splitAt 20
  let [_, _, _, _, altEntry, altBody] := extra | throw (IO.userError "wrong fixture length")
  let rows ← (entries.zip bodies).mapM fun (entry, body) => do
    pure (← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ entry), body)
  let [c1,c2,c3,c4,s12,s13,_,_,_,_,_,s32,_,_,s42,_] := rows.take 16
    | throw (IO.userError "missing commitments or shares")
  let recipient ← unwrap (CeremonyCommit.verify 1 pin a 2 (commit c2))
  let first := delivery c1 s12 1 2
  let third := delivery c3 s32 3 2
  let fourth := delivery c4 s42 4 2
  let batch := [first, third, fourth]
  let opener := openForTwo (ElectionContext.definition pin)
  let check := verify d recipient
  let accepted ← unwrap (check batch opener)
  unless accepted.recipientId.val == c2.1.id.val &&
      accepted.receipts.map (·.sender) == [1,3,4] &&
      accepted.receipts.map (·.commitId.val) == [c1.1.id.val, c3.1.id.val, c4.1.id.val] &&
      accepted.receipts.map (·.shareId.val) == [s12.1.id.val, s32.1.id.val, s42.1.id.val] do
    throw (IO.userError "wrong recipient or directed share receipts")

  -- A second valid 1→2 delivery opens to the same evaluation. Its receipt
  -- must identify that exact signed row even though the sender is unchanged.
  let altRow ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ altEntry)
  let alternate : Delivery := ⟨commit c1, ⟨altRow, altBody⟩, first.wrapped.set! 1712 0x2b⟩
  let alternateBatch := [alternate, third, fourth]
  let alternateOpener : OpenedShare.Opener := fun r =>
    if r.wrapped == alternate.wrapped then opener {r with wrapped := first.wrapped} else opener r
  refused (check alternateBatch opener) "ceremony.share"
  let alternateAccepted ← unwrap (check alternateBatch alternateOpener)
  unless altRow.id.val != s12.1.id.val &&
      alternateAccepted.receipts.map (·.shareId.val) == [altRow.id.val, s32.1.id.val, s42.1.id.val] do
    throw (IO.userError "alternate signed delivery lost its identity")

  -- Both deliveries are individually authentic and both open correctly.
  -- A final must name the exact set checked by this particular recipient.
  let reviewed : Digest ← if h : record.size = 32 then pure ⟨record,h⟩
    else throw (IO.userError "bad guardian record")
  let transcript : Ceremony.Rows := ((entries.zip bodies).take 16).map fun (raw,body) =>
    (⟨raw,none⟩,body)
  let budget : Ceremony.Budget := ⟨20,12⟩
  let ready ← unwrap (RecipientFinal.prepare d accepted reviewed transcript budget (scalar 142))
  let some (finalEntry, finalBody) := rows[17]? | throw (IO.userError "missing second final")
  let signed ← unwrap (CeremonyFinal.bind 1 (ElectionContext.definition pin) finalEntry finalBody)
  unless ready.message == CeremonyFinal.signingInput 1 (ElectionContext.definition pin) signed &&
      ready.body.signature.val.isEmpty do throw (IO.userError "wrong final preimage")
  refused (RecipientFinal.prepare d alternateAccepted reviewed transcript budget (scalar 142))
    "ceremony.incomplete"
  let changed := transcript.set 4 (⟨altEntry, none⟩, altBody)
  let other ← unwrap (Ceremony.checkExchange d budget recipient.valid changed)
  let otherRecord := other.guardianRecord pin
  refused (RecipientFinal.prepare d accepted otherRecord changed budget (scalar 142))
    "ceremony.incomplete"
  refused (RecipientFinal.prepare d alternateAccepted reviewed changed budget (scalar 142))
    "ceremony.incomplete"
  let updated ← unwrap (RecipientFinal.prepare d alternateAccepted otherRecord changed budget (scalar 142))
  unless updated.message != ready.message do throw (IO.userError "same message for changed record")
  for bad in [scalar 54, scalar q, zeros 31] do
    refused (RecipientFinal.prepare d accepted reviewed transcript budget bad) "ceremony.share"

  -- These substitutions all use real signed rows, including the delivery
  -- to guardian 3 and the recipient's own commitment.
  for bad in [[], [first, third], [first, fourth, fourth], [third, first, fourth],
      batch ++ [fourth], [delivery c1 s13 1 3, third, fourth],
      [{first with commit := commit c2}, third, fourth]] do
    refused (check bad opener) "ceremony.incomplete"

  -- Keep the public body hash coherent to reach signature verification.
  let body := s42.2.set! (s42.2.size - 1) (s42.2[s42.2.size - 1]! ^^^ 1)
  let entry := {s42.1 with bodyDigest := ⟨sha body, Log.sha_size _⟩}
  refused (check [first, third, {fourth with share := ⟨entry, body⟩}] opener) "ceremony.signature"
  refused (check [first, third, {fourth with share := ⟨s42.1, body⟩}] opener) "row.body-digest"
  for bad in [third.wrapped, fourth.wrapped.push 0] do
    refused (check [first, third, {fourth with wrapped := bad}] opener) "ceremony.share"
  -- A failure or invalid scalar on the last delivery rejects the whole batch.
  for bad in [none, some (scalar 39), some (scalar q), some (zeros 31)] do
    refused (check batch fun r => if r.wrapped == fourth.wrapped then bad else opener r)
      "ceremony.share"
  IO.println "Checked complete ordered guardian deliveries, signed rows and recipient openings."
