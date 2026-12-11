import SafeVote.Format2.Definition
import SafeVote.Format2.OpenedShare

/-! Public synthetic vectors from the commitment and share rows of
    tests/generate-views.ts. Guardian 1 signs the digest of 1,713 bytes of
    0x2a in place of its usual one-byte placeholder. Guardian 2 still signs
    one byte. The opener supplies test scalars and does no decryption. -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Format2.OpenedShare

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error why => throw (IO.userError why)

private def refused {α} (r : Check α) (wanted := "ceremony.share") : IO Unit := do
  match r with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error why => unless why == wanted do throw (IO.userError s!"expected {wanted}, got {why}")

private def entry (raw : Bytes) := unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw)

private def only (expected : Request) : Opener := fun r =>
  if r.transportPub == expected.transportPub && r.info == expected.info &&
      r.aad == expected.aad && r.wrapped == expected.wrapped then some (scalar 5) else none

private def boundaries : IO Unit := do
  -- At x = 2 these evaluate to 0 and q - 1. A reducing decoder would
  -- incorrectly accept q as another encoding of zero.
  let zero := [point (power g (q-2)), point g]
  let last := [point (power g (q-3)), point g]
  unless validOpening zero 2 (scalar 0) && validOpening last 2 (scalar (q-1)) do
    throw (IO.userError "canonical scalar boundary refused")
  for bad in [zeros 31, zeros 33, scalar q] do
    if validOpening zero 2 bad then throw (IO.userError "noncanonical zero")
  -- A linear example alone would not exercise powers above the first.
  let quadratic := [1, 2, 3].map fun a => point (power g a)
  unless validOpening quadratic 3 (scalar 34) && !validOpening quadratic 2 (scalar 34) do
    throw (IO.userError "wrong recipient evaluation")

def main : IO Unit := do
  boundaries
  let lines ← IO.FS.lines "tests/fixtures/opened-share.txt"
  let [raw,pin,c1,bc1,c2,bc2,s12,bs12,s21,bs21] ← lines.toList.mapM fun line => do
      let some b := Log.readBase64 line.toUTF8 | throw (IO.userError "bad base64")
      pure b
    | throw (IO.userError "bad opened share fixture")
  let pin : Digest ← if h : pin.size = 32 then pure ⟨pin,h⟩ else throw (IO.userError "bad pin")
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin raw)
  let a := d.election.authorities
  let hd := ElectionContext.definition pin
  let first : CeremonyCommit.Evidence := ⟨← entry c1, bc1⟩
  let second : CeremonyCommit.Evidence := ⟨← entry c2, bc2⟩
  let delivery : CeremonyShare.Evidence := ⟨← entry s12, bs12⟩
  let sender ← unwrap (CeremonyCommit.verify 1 pin a 1 first)
  let recipient ← unwrap (CeremonyCommit.verifyWith 1 pin a sender.valid 2 second)
  let check := CeremonyShare.verifyWith 1 pin a sender.valid
  let share ← unwrap (check 1 2 delivery)
  let reverse ← unwrap (check 2 1 ⟨← entry s21, bs21⟩)

  -- The typed opening API requires checked rows for exactly this pair.
  for (i,j) in [(0,2),(1,0),(1,1),(2,1),(1,3)] do
    refused (check i j delivery) "ceremony.incomplete"
  refused (CeremonyCommit.verifyWith 1 pin a sender.valid 2 first) "ceremony.incomplete"
  let b := sender.body
  for bad in [point 0, point p, point (p-1), zeros 511, zeros 1 ++ point g] do
    refused (GuardianProof.verify hd 2 2 1 (b.commitments.set 0 bad)
      b.transportPub.val b.challenge b.responses) "suite.element"

  let wrapped : Bytes := ⟨Array.replicate 1713 0x2a⟩
  let some context := Hash.Sha256.Hex.decode?
    "7376322f736861726500835820c9dc57341363f10a35d68fe9887c1e95ad20aad31d1dea76bacc33f91a7b8d4e0102"
    | throw (IO.userError "bad info vector")
  let expected : Request := ⟨⟨Array.replicate 1665 0xa2⟩, context, .empty, wrapped⟩
  let openShare := verify sender recipient share
  let accepted ← unwrap (openShare wrapped (only expected))
  unless accepted.opened == scalar 5 do throw (IO.userError "wrong opened share")
  for changed in [{expected with transportPub := sender.body.transportPub.val},
      {expected with info := info pin 1 2}, {expected with info := info hd 2 1},
      {expected with aad := zeros 1}, {expected with wrapped := wrapped.push 0}] do
    refused (openShare wrapped (only changed))
  refused (openShare wrapped (fun _ => none))
  -- P₁(x) = 3 + x. The other guardian's evaluation, a reordered polynomial
  -- or a congruent out-of-range value cannot stand in for P₁(2).
  for bad in [scalar 4, scalar 6, scalar 7, scalar (q+5), fixed 31 5, fixed 33 5] do
    refused (openShare wrapped (fun _ => some bad))
  for bad in [wrapped.push 0, wrapped.extract 1 wrapped.size, wrapped.set! 1712 0] do
    refused (openShare bad (fun _ => some (scalar 5)))
  -- Here the digest matches and the opener offers the correct P₂(1).
  -- Only the transport width rules this delivery out.
  let short : Bytes := ⟨#[2]⟩
  unless reverse.body.wrappedDigest.val == sha short &&
      validOpening recipient.body.commitments 1 (scalar 6) do throw (IO.userError "wrong reverse fixture")
  refused (verify recipient sender reverse short (fun _ => some (scalar 6)))
  IO.println "Opened ceremony share matched the signed direction, transport context and polynomial."
