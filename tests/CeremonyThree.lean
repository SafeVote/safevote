import SafeVote.Format2.Ceremony

/-! Public two-of-three ceremony. The three test polynomials are 3+x,
    4+2x and 5+3x. Only digests of wrapped shares appear in public replay.
    The last two fixture lines are a second signed final for guardian 3. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (r : Check α) (wanted : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def decode (raw : Bytes) := LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-three.txt"
  let raw :: pin :: record :: hash :: rows ← lines.toList.mapM fun s => do
      let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "invalid fixture encoding")
      pure b
    | throw (IO.userError "missing definition or digests")
  let (entries, rest) := rows.splitAt 12
  let (bodies, extra) := rest.splitAt 12
  let [otherEntry, otherBody] := extra | throw (IO.userError "invalid fixture length")
  let digest : Digest ← if h : pin.size = 32 then pure ⟨pin,h⟩ else throw (IO.userError "invalid pin")
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test digest raw)
  let a := d.election.authorities
  unless a.threshold == 2 && a.guardians.length == 3 do throw (IO.userError "wrong roster")
  let hd := ElectionContext.definition digest
  let rows := entries.zip bodies
  let replay := fun (xs : List (Bytes × Bytes)) =>
    Ceremony.replay d ⟨12,6⟩ (xs.map fun x => ⟨x.1,none⟩) (xs.map Prod.snd)
  let r ← unwrap (replay rows)
  unless r.guardianRecord.val == record && r.digest.val == hash && r.entries == entries &&
      r.keys.joint == power g 12 && r.keys.shares == [power g 18, power g 24, power g 30] do
    throw (IO.userError "wrong ceremony transcript or derived keys")
  -- Check the order against explicit pairs independent of the replay enumerator.
  let expected : List (UInt64 × UInt64) := [(1,2),(1,3),(2,1),(2,3),(3,1),(3,2)]
  for (raw,body) in (rows.drop 3).take 6, pair in expected do
    let b ← unwrap (CeremonyShare.bind 1 hd (← unwrap (decode raw)) body)
    unless (b.sender,b.recipient) == pair do throw (IO.userError "wrong share order")

  -- Exercise the scan directly so a length refusal cannot come from the
  -- outer replay budget. A replacement attachment is illegal on any share.
  match h : Authorities.validate a with
  | .error why => throw (IO.userError why)
  | .ok () =>
    let deliveries : Ceremony.Rows := ((rows.drop 3).take 6).map fun (raw, body) =>
      (⟨raw, none⟩, body)
    let scan := Ceremony.scanShares digest a h
    let ids ← unwrap (scan ⟨12,6⟩ deliveries)
    let expectedIds ← deliveries.mapM fun (row, _) => do
      let entry ← unwrap (decode row.raw)
      pure entry.id
    unless ids.val == expectedIds do throw (IO.userError "wrong share identifiers")
    refused (scan ⟨11,6⟩ deliveries) "limits.exceeded"
    refused (scan ⟨12,5⟩ deliveries) "limits.exceeded"
    refused (scan ⟨12,6⟩ deliveries.tail) "ceremony.incomplete"
    refused (scan ⟨12,6⟩ (deliveries ++ deliveries)) "ceremony.incomplete"
    let (firstRow, firstBody) :: _ := deliveries | throw (IO.userError "missing delivery")
    let attached := {firstRow with replacement := some (.empty, .empty)}
    refused (scan ⟨12,6⟩ ((attached, firstBody) :: deliveries.tail)) "encoding.shape"

  -- Keep entry and body together so swaps and duplicates reach the order check.
  for i in [3,4] do
    refused (replay ((rows.set i rows[i+1]!).set (i+1) rows[i]!)) "ceremony.incomplete"
  refused (replay (rows.eraseIdx 6)) "ceremony.incomplete"
  refused (replay (rows.set 7 rows[6]!)) "ceremony.incomplete"
  let (share, body) := rows[3]!
  let last := body.size - 1
  let bad := body.set! last (body[last]! ^^^ 1)
  refused (replay (rows.set 3 (share,bad))) "row.body-digest"
  let entry ← unwrap (decode share)
  let rebound := LogEntry.codec.encode {entry with bodyDigest := ContestProof.digest bad}
  refused (replay (rows.set 3 (rebound,bad))) "ceremony.signature"

  -- A genuine signature attests to guardian 2's share key in guardian 3's slot.
  let final ← unwrap (CeremonyFinal.bind 1 hd (← unwrap (decode otherEntry)) otherBody)
  let some third := a.guardians[2]? | throw (IO.userError "missing third guardian")
  unless final.index == 3 && final.guardianRecord.val == record &&
      final.jointKey.val == r.keys.jointBytes && final.shareKey.val == r.keys.shareBytes[1]! &&
      CeremonyFinal.signatureOK third.recordKey.pub (CeremonyFinal.signingInput 1 hd final)
        final.signature.val do
    throw (IO.userError "expected a signed final with the wrong share key")
  refused (replay (rows.set 11 (otherEntry,otherBody))) "ceremony.incomplete"
  IO.println "Two-of-three ceremony replay, ordered shares, derived keys and signed mismatch passed."
