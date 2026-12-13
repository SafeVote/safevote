import SafeVote.Format2.AccountIndex
import SafeVote.Format2.Ceremony

/-! Account-index capacity in isolation. The public rehearsal supplies two genuine
hybrid credentials and the signed election's actual permitted types and authority
keys. We reuse those two credentials across synthetic handles. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "wrong fixture pin length")

private def handle (i : Nat) : Digest :=
  ⟨((ByteArray.mk (Array.replicate 30 0)).push (i / 256).toUInt8).push i.toUInt8,
    by simp [ByteArray.size]⟩

private def refused {α : Type} (why : String) (result : Check α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {why}")
  | .error e => unless e == why do throw (IO.userError s!"expected {why}, got {e}")

def main : IO Unit := do
  let file ← IO.FS.lines "tests/fixtures/revision.txt"
  let field (i : Nat) := do
    let some line := file[i]? | throw (IO.userError "missing fixture field")
    let some bytes := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture field")
    pure bytes
  let pin ← digest (← field 1)
  let code ← digest (← field 2)
  let d ← IO.ofExcept (Definition.read Definition.profileCaps .test pin (← field 0))
  let entries ← ([9,10,11,12,13,14] : List Nat).mapM field
  let bodies ← ([19,20,21,22,23,24] : List Nat).mapM field
  let ceremony ← IO.ofExcept (Ceremony.replay d ⟨6,4⟩ (entries.map fun b => ⟨b,none⟩) bodies)
  let some style := d.election.styles.head? | throw (IO.userError "no fixture style")
  let config := d.config ⟨ContestProof.digest (← field 3),ceremony.digest,ceremony.keys,ceremony.entries,code⟩ style
  let initial ← field 28
  let second ← field 5
  let leaf ← IO.ofExcept (Roll.readLeaf (← field 4))
  let secondId := ContestProof.digest second
  unless leaf.credentialId != secondId do throw (IO.userError "expected distinct credentials")
  let makePair := fun i =>
    let (credential, id) := if i % 2 == 0 then (initial, leaf.credentialId) else (second, secondId)
    (({ leaf with handle := handle i, credentialId := id }).encode, credential)
  let build := Audit.AccountIndex.buildCounty config d.election.styles
  let n := 48898
  -- Reverse order deliberately distinguishes the input order from tree-key order.
  let pairs := (List.range n).reverse.map makePair
  let start ← IO.monoMsNow
  let large ← IO.ofExcept (build pairs)
  unless large.table.size == n && large.roster.map (·.pair) == pairs &&
      (large.table.get? (handle n).val).isNone do
    throw (IO.userError "wrong roster, order or unknown-handle lookup")
  for i in [0, n/2, n-1] do
    let some a := large.table.get? (handle i).val | throw (IO.userError "missing account")
    unless a.registration.pair == makePair i && a.current.id == a.registration.leaf.credentialId &&
        a.admission == Admission.initial do throw (IO.userError "wrong initial account")
  let elapsed := (← IO.monoMsNow) - start
  let p := makePair 0
  let bad := (p.1,second)
  refused "roll.order" (build [p,makePair 1,p])
  refused "row.body-digest" (build [p,p,bad])
  -- Pin the malformed credential itself so the digest passes and the
  -- curve-point check rejects its all-zero EC coordinate bytes.
  let invalidKey := Cbor.encode (.array [.text "voter-hybrid", .bytes (zeros 2049), .array []])
  refused "credential.type" (build [(({leaf with credentialId := ContestProof.digest invalidKey}).encode,invalidKey)])
  refused "encoding.truncated" (build [(.empty,second)])
  refused "limits.exceeded" (build (bad :: pairs))
  refused "limits.exceeded" (Audit.AccountIndex.build config d.election.styles (pairs.take 65))
  IO.println s!"{n} county accounts, two retained credentials checked against the signed policy; {elapsed} ms."
