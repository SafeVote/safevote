import SafeVote.Log.Exchange

open SafeVote.Profile (Bytes)
open SafeVote.Log SafeVote.Log.Exchange

private def fixture (name : String) := IO.FS.readBinFile ("tests/log/c2sp/" ++ name ++ ".txt")

private def require (label : String) (ok : Bool) : IO Unit :=
  unless ok do throw (IO.userError label)

private def get {α} (label : String) (x : Option α) : IO α :=
  match x with | some a => pure a | none => throw (IO.userError label)

private def fromKey (v : Bytes) : Option Signer := do
  let (n,k) ← readVkey assigned v
  return ⟨n,[k]⟩

private def status (x : Except Nat Checkpoint) := match x with
  | .ok _ => 200
  | .error n => n

def main : IO Unit := do
  let policy ← fixture "policy"
  let request ← fixture "request"
  let response ← fixture "reply"
  let proof ← fixture "proof"
  let ds ← get "policy" (readPolicy policy)
  let .log vk _ :: .witness _ wk _ :: _ := ds | throw (IO.userError "fixture policy")
  let log ← get "log key" (fromKey vk)
  let witness ← get "witness key" (fromKey wk)
  let r ← get "request" (readRequest request)
  let p ← get "proof" (readProof proof)
  let lines ← get "response" (readReply response)
  let (n,c) ← get "checkpoint" (readSigned r.note)
  let leaf := leafHash (ascii "public fixture A")
  let prior : Checkpoint := ⟨c.origin,1,leaf,[]⟩
  require "policy round trip" (printPolicy ds == some policy)
  require "request round trip" (printRequest r == some request && r.old == 1)
  require "reply round trip" (printReply lines == some response)
  require "proof round trip" (printProof p == some proof && p.index == 0 &&
    p.extra == some (ascii "untrusted context"))
  require "valid add-checkpoint" (status (checkRequest [log] (some prior) request) == 200)
  require "size conflict at newer head" (status (checkRequest [log] (some c) request) == 409 &&
    printConflict c.size == some (ascii "2\n") && readConflict sizeMediaType (ascii "2\n") == some 2)
  require "size-conflict grammar" ((readConflict "text/plain" (ascii "2\n")).isNone &&
    (readConflict sizeMediaType (ascii "02\n")).isNone && (readConflict sizeMediaType (ascii "2")).isNone)
  require "unknown log" (status (checkRequest [] (some prior) request) == 404)
  require "malformed request" (status (checkRequest [log] (some prior) (ascii "old 01\n\n" ++ r.note)) == 400)
  let call := fun (old : Nat) (path : List Bytes) => do
    let raw ← printRequest {r with old, proof := path}
    return status (checkRequest [log] (some prior) raw)
  require "old above checkpoint" (call 3 [] == some 400)
  require "consistency siblings" (call 1 [leaf] == some 422 && call 1 [] == some 422)
  require "too many siblings" ((printRequest {r with proof := List.replicate 64 leaf}).isNone)
  let initial ← get "first" (printRequest {r with old := 0, proof := []})
  let extra ← get "first plus sibling" (printRequest {r with old := 0})
  require "bootstrap" (status (checkRequest [log] none initial) == 200 &&
    status (checkRequest [log] none extra) == 422)
  let l ← get "log line" n.lines.head?
  let changed ← get "changed log" (printNote {n with lines := [{l with signature := l.signature.push 0}]})
  let badLog ← get "wrong signature request" (printRequest {r with note := changed})
  require "known invalid log signature" (status (checkRequest [log] (some prior) badLog) == 403)
  require "response signature" (checkReply witness r.note response)
  let w ← get "witness line" lines.head?
  let time ← get "timestamp" (stamp w.signature)
  let expected ← fixture "subtree-base64"
  require "independent subtree signing input" ((base64 (subtreeMessage witness.name time c.origin 0 c.size c.root)).push 10 == expected)
  let sibling := leafHash (ascii "public fixture B")
  let expectedSubtree ← fixture "nonroot-base64"
  let raw ← fixture "nonroot-signature"
  let signature ← get "subtree signature" (readBase64 (raw.extract 0 (raw.size - 1)))
  let k ← get "subtree key" witness.keys.head?
  let subtree := fun h => subtreeMessage witness.name 0 c.origin 1 2 h
  require "independent non-root subtree bytes and verdicts"
    ((base64 (subtree sibling)).push 10 == expectedSubtree &&
      partsOK k.type k.material (subtree sibling) signature &&
      !partsOK k.type k.material (subtree leaf) signature)
  let bad ← get "altered witness" (printReply [{w with signature := w.signature.push 0}])
  require "invalid response" (!checkReply witness r.note bad && !checkReply witness p.note (← get "unrelated" (printReply [l])))
  require "response grammar" ((readReply (ascii "extra\n\n" ++ response)).isNone &&
    (readReply (response ++ response)).isNone && (readReply .empty).isNone)
  require "verified quorum and inclusion" (checkProof policy leaf proof)
  let insufficient ← get "partial proof" (printProof {p with note := r.note ++ response})
  require "nested threshold unmet" (!checkProof policy leaf insufficient)
  let wrong ← get "wrong inclusion" (printProof {p with path := [leaf]})
  require "modified proof" (!checkProof policy leaf wrong && !checkProof policy (leafHash (ascii "other")) proof)
  let changedExtra ← get "changed extra" (printProof {p with extra := none})
  require "extra is untrusted" (checkProof policy leaf changedExtra)
  let nonePolicy := ascii "log " ++ vk ++ ascii "\nquorum none\n"
  require "explicit log-only quorum" ((verifyPolicy nonePolicy r.note).isSome)
  let logKey ← get "log public key" log.keys.head?
  let otherVkey ← get "other log vkey" (vkey (ascii "other.example") {logKey with material := leaf})
  let multi := ascii "log " ++ otherVkey ++ ascii " https://other.example/\n" ++ nonePolicy
  require "any configured log" ((verifyPolicy multi r.note).isSome &&
    (verifyPolicy (ascii "log " ++ otherVkey ++ ascii "\nquorum none\n") r.note).isNone)
  let duplicate ← get "same key, other name" (vkey (ascii "other.example") logKey)
  require "duplicate underlying log key" ((readPolicy (ascii "log " ++ duplicate ++ ascii "\n" ++ nonePolicy)).isNone)
  for h in ["c2sp.org/tlog-proof@v1\nindex 00", "c2sp.org/tlog-proof@v1\nextra !\nindex 0",
      "c2sp.org/tlog-proof@v1\nindex 0\nYQ==", "c2sp.org/tlog-proof@v2\nindex 0"] do
    require "malformed proof" ((readProof (ascii h ++ ascii "\n\n" ++ r.note)).isNone)
  let setup := ascii "witness w " ++ wk ++ ascii "\n"
  for tail in ["group g 2 w w\n", "group g any missing\n", "group g 0 w\n",
      "group g any w\ngroup h any w\n", "group h any g\n"] do
    require "invalid policy graph" ((readPolicy (setup ++ ascii tail ++ ascii "quorum w\n")).isNone)
  for tail in ["quorum missing\n", "quorum w\nquorum none\n", "quorum w", ""] do
    require "invalid quorum" ((readPolicy (setup ++ ascii tail)).isNone)
  require "duplicate key" ((readPolicy (setup ++ ascii "witness x " ++ wk ++ ascii "\nquorum x\n")).isNone)
  let spaced := ascii "# comment\n\t " ++ setup ++ ascii "group g all w\nquorum g\n"
  require "normalized policy" ((readPolicy spaced).bind printPolicy ==
    some (setup ++ ascii "group g 1 w\nquorum g\n"))
  IO.println "C2SP witness exchange, group quorum, inclusion and independent subtree bytes passed"
