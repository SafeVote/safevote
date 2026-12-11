import SafeVote.Format2.Ceremony

/-! Public 3-of-4 replay. Guardian i commits to (i+2) + i·x + (i+4)·x².
    Independently signed alternatives test the threshold, the exchange
    digest and the share selected by a final row. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def checked {α} (r : Check α) : IO α := IO.ofExcept r

private def refuse {α} (r : Check α) (code : String) : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {code}")
  | .error e => unless e == code do throw (IO.userError s!"expected {code}, got {e}")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/ceremony-four.txt"
  let some (raw :: pin :: record :: hash :: rest) :=
    lines.toList.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "invalid public fixture")
  let (entries, rest) := rest.splitAt 20
  let (bodies, rest) := rest.splitAt 20
  let [f4, bf4, c1, bc1, s12, bs12] := rest | throw (IO.userError "missing signed alternatives")
  let digest := ContestProof.digest raw
  unless digest.val == pin do throw (IO.userError "wrong definition pin")
  let d ← checked (Definition.read ⟨1,2,2,1,0,17,false⟩ .test digest raw)
  let a := d.election.authorities
  unless a.threshold == 3 && a.guardians.map (·.index) == [1,2,3,4] do
    throw (IO.userError "expected three of four guardians")
  let rows := entries.map fun raw => RollPrefix.Row.mk raw none
  let budget : Ceremony.Budget := ⟨20,12⟩
  let result ← checked (Ceremony.replay d budget rows bodies)
  let keys := result.keys
  unless result.guardianRecord.val == record && result.digest.val == hash &&
      result.entries == entries && keys.joint == power g 18 &&
      keys.shares == [54,142,282,474].map (power g) do
    throw (IO.userError "unexpected transcript or quadratic share keys")
  let decode := LogEntry.decode ⟨16, Log.maxEntryBytes⟩
  let exchangeEntries ← checked ((entries.take 16).mapM decode)
  let directions ← (exchangeEntries.drop 4).mapM fun e => do
    let [.uint i,.uint j] := e.publicFields | throw (IO.userError "missing share direction")
    pure (i,j)
  unless directions == [(1,2),(1,3),(1,4),(2,1),(2,3),(2,4),
                        (3,1),(3,2),(3,4),(4,1),(4,2),(4,3)] do
    throw (IO.userError "wrong order of directed shares")
  refuse (Ceremony.replay d ⟨19,12⟩ rows bodies) "limits.exceeded"
  refuse (Ceremony.replay d ⟨20,11⟩ rows bodies) "limits.exceeded"

  -- Before any final is signed, the exchange must bind every delivery, even
  -- those between other guardians. Its budget covers the complete ceremony.
  match valid : Authorities.validate a with
  | .error code => throw (IO.userError code)
  | .ok () =>
    let all := rows.zip bodies
    let exchange := all.take 16
    let check := fun budget => Ceremony.checkExchange d budget valid
    let x ← checked (check budget exchange)
    let ids := exchangeEntries.map (·.id)
    unless x.commits == ids.take 4 && x.shares == ids.drop 4 &&
        (x.guardianRecord digest).val == record && x.keys.jointBytes == keys.jointBytes &&
        x.keys.shareBytes == keys.shareBytes do
      throw (IO.userError "exchange differs from the signed ceremony")
    refuse (check budget (all.take 15)) "ceremony.incomplete"
    refuse (check budget (all.take 17)) "ceremony.incomplete"
    refuse (check ⟨19,12⟩ exchange) "limits.exceeded"
    refuse (check ⟨20,11⟩ exchange) "limits.exceeded"
    -- Guardian 2 must detect a bad signature on the 1 → 3 delivery.
    let body := bodies[5]!
    let last := body.size - 1
    let bad := body.set! last (body[last]! ^^^ 1)
    let entry ← checked (decode entries[5]!)
    let raw := LogEntry.codec.encode {entry with bodyDigest := ContestProof.digest bad}
    refuse (check budget (exchange.set 5 (⟨raw,none⟩,bad))) "ceremony.signature"

    -- A different signed delivery is admissible before finals, but the old
    -- finals cannot certify its new guardian record.
    let changed := rows.set 4 ⟨s12,none⟩
    let changedBodies := bodies.set 4 bs12
    let alternate ← checked (check budget ((changed.zip changedBodies).take 16))
    let replacement ← checked (decode s12)
    unless alternate.commits == x.commits && alternate.shares == x.shares.set 0 replacement.id &&
        (alternate.guardianRecord digest).val != record do
      throw (IO.userError "alternate delivery did not bind its own guardian record")
    refuse (Ceremony.replay d budget changed changedBodies) "ceremony.incomplete"

  -- Each alternative below passes its signature and proof checks when only
  -- the disputed value changes. Replay derives both values independently.
  let _ ← checked (CeremonyCommit.verify 1 digest {a with threshold := 2} 1
    ⟨← checked (decode c1), bc1⟩)
  refuse (Ceremony.replay d budget (rows.set 0 ⟨c1,none⟩) (bodies.set 0 bc1)) "proof.guardian"
  let other ← checked (ElectionContext.Keys.read 4 keys.jointBytes
    (keys.shareBytes.set 3 keys.shareBytes[2]!))
  let _ ← checked (CeremonyFinal.verify 1 digest a 4 result.guardianRecord other
    ⟨← checked (decode f4), bf4⟩)
  refuse (Ceremony.replay d budget (rows.set 19 ⟨f4,none⟩) (bodies.set 19 bf4)) "ceremony.incomplete"
  IO.println "Three-of-four exchange, twelve directions, quadratic shares and signed refusals passed."
