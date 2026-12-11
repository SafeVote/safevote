import SafeVote.Format2.Close
import SafeVote.Format2.Definition

/-! Signed closes from the independently generated public exercise. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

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

private def fixture (name : String) : IO (Authorities.Block × Digest × List Bytes) := do
  let lines ← IO.FS.lines s!"tests/fixtures/{name}.txt"
  let fields ← lines.toList.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let raw :: pin :: code :: _ := fields | throw (IO.userError "missing pins")
  let d ← unwrap (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  return (d.election.authorities, ← digest code, fields)

private def entry (raw : Bytes) := unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw)

def main : IO Unit := do
  let (a,code,fields) ← fixture "closed"
  let [v,r,c,e,k,vb,_,_,_,kb,_,vs,vsb,_,_,_,_,_,bad,badBody,other,otherBody] :=
      (fields.drop 38).take 22 | throw (IO.userError "missing close rows")
  let prior := (fields.drop 9).take 11
  let voting ← entry v
  let verify := Close.verify a 1 code
  let first ← unwrap (verify "voting" prior voting vb)
  let last ← unwrap (verify "canvass" (prior ++ [v,r,c,e]) (← entry k) kb)
  unless first.fingerprints.isEmpty && first.body.size == 11 && last.body.size == 15 do
    throw (IO.userError "wrong checkpoint sizes")
  let hashed ← unwrap (verify "voting" prior (← entry vs) vsb)
  let [(hash, value)] := hashed.fingerprints | throw (IO.userError "missing fingerprint")
  unless hash.val == "shake256-48" && value.size == 48 do throw (IO.userError "wrong fingerprint")
  refused (verify "canvass" prior voting vb) "close.order"
  refused (verify "voting" (prior.take 10) voting vb) "close.root"
  refused (verify "voting" prior.reverse voting vb) "close.root"
  refused (verify "voting" prior (← entry bad) badBody) "close.root"
  refused (verify "voting" prior (← entry other) otherBody) "close.quorum"
  refused (verify "voting" prior {voting with publicFields := []} vb) "row.public"
  refused (verify "voting" prior {voting with critical := false} vb) "encoding.shape"
  refused (verify "voting" prior voting vsb) "row.body-digest"
  refused (verify "voting" prior {voting with id := code} vb) "row.id"

  -- Isolate quorum verification under a different, component-disjoint
  -- roster. Both record signatures cover the exact voting statement. This
  -- is not a new authenticated definition or witnessed election.
  let (spare,_,_) ← fixture "multi"
  let [extra] := a.canvass | throw (IO.userError "expected one canvass member")
  let added : Authorities.Witness := ⟨"second.example/witness", extra.key, extra.recordKey⟩
  let two := {a with
    witnesses := a.witnesses ++ [added], witnessThreshold := 2,
    canvass := spare.canvass}
  let alternate ← unwrap (Close.bind 1 code (← entry other) otherBody)
  let [(0,s)] := first.body.signatures | throw (IO.userError "missing witness")
  let [(0,t)] := alternate.signatures | throw (IO.userError "missing second signer")
  let check := fun (roster : Authorities.Block) (ss : List (UInt64 × Bytes)) =>
    let pairs := ss.map fun (i,sig) => Cbor.Value.array [.uint i, .bytes sig]
    let raw := Cbor.encode (.array (Close.statement first.body ++ [.array pairs]))
    Close.verify roster 1 code "voting" prior {voting with bodyDigest := ContestProof.digest raw} raw
  -- Keep the signed statement and its id fixed. The changed body is
  -- anchored to its own digest so both roles reach signature verification.
  for (kind,priorEntries,e,b) in [("voting",prior,voting,first.body),
      ("canvass",prior ++ [v,r,c,e],← entry k,last.body)] do
    let [(0,original)] := b.signatures | throw (IO.userError "missing close signature")
    let altered := original.set! 0 (original[0]! ^^^ 1)
    let raw := Cbor.encode (.array (Close.statement b ++ [.array [.array [.uint 0,.bytes altered]]]))
    refused (verify kind priorEntries {e with bodyDigest := ContestProof.digest raw} raw) "close.quorum"
  let [w] := a.witnesses | throw (IO.userError "expected one witness")
  let swapped := {a with witnesses := [{w with recordKey := extra.recordKey}],
                         canvass := [{extra with recordKey := w.recordKey}]}
  refused (Close.verify swapped 1 code "canvass" (prior ++ [v,r,c,e]) (← entry k) kb) "close.quorum"
  let _ ← unwrap (check two [(0,s),(1,t)])
  refused (check two [(0,s)]) "close.quorum"
  refused (check two [(0,s),(0,s)]) "close.quorum"
  refused (check two [(1,t),(0,s)]) "close.quorum"
  refused (check two [(0,s),(2,t)]) "close.quorum"
  let one := {two with witnessThreshold := 1}
  let _ ← unwrap (check one [(1,t)])
  refused (check one [(0,s),(1,s)]) "close.quorum"
  refused (check {two with canvass := a.canvass} [(0,s),(1,t)]) "definition.invalid"

  -- Duplicate and descending fingerprint tokens are malformed before any
  -- signature work, even when the entry binds their literal order.
  let x : Close.Field := ⟨.empty, by decide⟩
  for (l,h) in [(Cbor.Token.of "z", Cbor.Token.of "aa"), (.of "a", .of "a")] do
    let b := {first.body with prints := ⟨[(l,x),(h,x)], by simp [headerLimit]⟩}
    let raw := Close.codec.encode b
    let bound := {voting with
      bodyDigest := ContestProof.digest raw,
      id := ContestProof.digest (Close.signingInput 1 code b)}
    refused (verify "voting" prior bound raw) "encoding.shape"
  IO.println "Verified both close roles, exact log prefixes, ordered fingerprints and quorum boundaries"
