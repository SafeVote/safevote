import SafeVote.Format2.DefinitionAmendment
import SafeVote.Format2.Definition

/-! Verify the two signed reference rows independently of the version chain.
    The altered rows keep the entry digest current to reach each inner guard. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor
open SafeVote.Format2.DefinitionAmendment

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let get (i : Nat) := do
    let some line := lines[i]? | throw (IO.userError s!"missing field {i}")
    let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
  let entry (i : Nat) := do unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ (← get i))
  let pin ← digest (← get 1)
  let code ← digest (← get 2)
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test pin (← get 0))
  let a := d.election.authorities
  -- Zero-based fields 5 and 6 of the fixed-seed definition-amend fixture, issuer and reviewer signatures.
  let wire ← get 5
  let e ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ wire)
  let raw ← get 6
  let first ← unwrap (verify a 1 code e raw)
  let [.uint 1, .bytes newDefinition] := e.publicFields
    | throw (IO.userError "first amendment public fields changed")
  let hex := Hash.Sha256.Hex.encode
  unless hex (sha wire) == "9d53245f5929c6110f24d89cb40cd8b19beed7cc78dad0dbc615f7daaf80b2d3" &&
      hex (sha raw) == "f985e5ecbc3b771c490d5c6cd3e7fac7e22a57138a28b50939a40e708a40660c" &&
      hex e.id.val == "5b0f59a99007db4438ea2d36c5457c2dfcd7c7d8930bbd12581c1ef414bbb42f" &&
      sha (signingInput 1 code first.body) == e.id.val &&
      hex newDefinition == "4e8b744ec5cfa71bdd4cef6395ffe253f1cb1b12ecb4ef51308a9f2e49c2fe4b" &&
      LogEntry.codec.encode e == wire do throw (IO.userError "first signed amendment fixture changed")
  let check := verifyWith a first.valid 1 code
  let second ← unwrap (check (← entry 7) (← get 8))
  let b := first.body
  let some citation := b.evidence | throw (IO.userError "missing notice")
  unless b.number == 1 && b.previous == pin && b.definitionDigest == ContestProof.digest (← get 3) &&
      b.effects == [(.of "city",.of "count")] && citation.kind.val == "correction" &&
      citation.reference == "Test notice 12" && citation.digest.isNone && codec.encode b == raw &&
      second.body.number == 2 && second.body.previous == b.definitionDigest &&
      second.body.definitionDigest == ContestProof.digest (← get 4) &&
      second.body.effects == [(.of "city",.of "void")] && second.body.evidence.isNone do
    throw (IO.userError "wrong amendment fields")

  refused (check (← entry 9) (← get 10)) "amend.signature"
  refused (check (← entry 11) (← get 12)) "amend.signature"
  refused (verify {a with reviewer := a.issuer} 1 code e raw) "definition.invalid"
  refused (verify a 1 pin e raw) "row.id"
  refused (check {e with critical := false} raw) "encoding.shape"
  refused (check {e with version := 2} raw) "row.unknown-critical"
  refused (check {e with rowType := .of "roll-amend"} raw) "row.unknown-critical"
  refused (check e (← get 8)) "row.body-digest"
  refused (check {e with id := code} raw) "row.id"
  refused (check {e with publicFields := [.uint 2,.bytes b.definitionDigest.val]} raw) "row.public"
  refused (check {e with publicFields := [.uint 1,.bytes b.previous.val]} raw) "row.public"
  refused (check e (zeros (headerLimit + 1))) "row.oversize"

  let rebound := fun bytes => check {e with bodyDigest := ContestProof.digest bytes} bytes
  let pair := Value.array [.bytes b.issuerSig.val,.bytes b.reviewerSig.val]
  let fields := statement b ++ [pair]
  let change := fun i x => rebound (Cbor.encode (.array (fields.set i x)))
  refused (change 0 (.uint 2)) "row.id"
  refused (change 1 (.bytes (zeros 31))) "encoding.shape"
  refused (change 3 (.array [.array [.text "city",.text "keep"]])) "amend.contests"
  refused (change 3 (.array [.array [.text "",.text "void"]])) "encoding.token"
  refused (change 4 (.array [.array [.text "unknown",.text "x",.array []]])) "encoding.shape"
  refused (change 4 (.array [.array [.text "statute",.text "",.array []]])) "encoding.shape"
  refused (change 4 (.array [.array [.text "statute",.text "x",.array [.bytes (zeros 31)]]]))
    "encoding.shape"
  refused (change 4 (.array [.array [.text "statute",.text "bad\nline",.array []]]))
    "encoding.control-char"
  let reviewer := b.reviewerSig.val
  refused (change 5 (.array [.bytes b.issuerSig.val,.bytes (reviewer.set! 0 (reviewer[0]! ^^^ 1))]))
    "amend.signature"
  refused (change 5 (.array [.bytes b.reviewerSig.val,.bytes b.issuerSig.val])) "amend.signature"
  refused (change 5 (.array [.bytes b.issuerSig.val,.bytes (b.reviewerSig.val.extract 0 3405)]))
    "amend.signature"
  refused (change 5 (.array [.bytes b.issuerSig.val,.bytes .empty])) "amend.signature"
  refused (rebound (Cbor.encode (.array (List.replicate 3100 (.uint 0))))) "limits.exceeded"
  -- With an updated ID the original signatures still cannot authenticate a changed citation.
  let altered := {b with evidence := some {citation with kind := .of "court-order", digest := some pin}}
  let changed := codec.encode altered
  let updated := {e with bodyDigest := ContestProof.digest changed,
                          id := ContestProof.digest (signingInput 1 code altered)}
  refused (check updated changed) "amend.signature"
  IO.println "Definition amendments matched both record keys, the signed statement and public fields."
