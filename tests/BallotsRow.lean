import SafeVote.Format2.BallotsRow

/-! Independent signed opened-ballot reports against a supplied two-chunk stage.
    Exercise row key role, entry binding, all ordered audit IDs and the limit of
    the signature claim when a member signs different plaintext marks. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def read (s : String) : IO Bytes := do
  let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "invalid fixture encoding")
  return b

private def unpack {α} (v : Check α) : IO α := match v with
  | .ok x => pure x
  | .error why => throw (IO.userError why)

private def refuse {α} (v : Check α) (why : String) : IO Unit := match v with
  | .ok _ => throw (IO.userError s!"accepted instead of {why}")
  | .error e => unless e == why do throw (IO.userError s!"wanted {why}, got {e}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "bad digest")

private def fixed (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

private def signer (row record : Bytes) : Authorities.Signer :=
  ⟨⟨.of "mldsa65-p384",row⟩,⟨.of "mldsa65-p384-slh192s",record⟩⟩

private def pairs : List Bytes → IO (List BallotsRow.Attachment)
  | [] => pure []
  | e::b::rest => return ⟨e,b⟩ :: (← pairs rest)
  | _ => throw (IO.userError "missing body")

private def ctRow (r : Nat) : WriteInOpening.Row :=
  #[0,1].map fun t =>
    let nonce := 11 + r*2 + t
    let x := if t = 0 then 1 else (65+r)*256
    (point (power g nonce),point (power g (12*nonce+x)))

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
  let [raw,pin,election] ← (lines.toList.take 3).mapM read | throw (IO.userError "missing pins")
  let d ← unpack (Definition.read {Definition.profileCaps with roll := 3} .test (← digest pin) raw)
  let code ← digest election
  let generated ← IO.Process.run {cmd := "node", args := #["tests/ballots-row-vectors.ts"]}
  let pk :: rk :: pk' :: rk' :: rest ← (generated.trimAscii.toString.splitOn "\n").mapM read
    | throw (IO.userError "missing canvass keys")
  let a := {d.election.authorities with canvass := [signer pk rk,signer pk' rk'], canvassThreshold := 2}
  let stage : OpenRow.SuppliedStage := ⟨fixed 3,fixed 4,#[#[ctRow 0],#[ctRow 1,ctRow 2]]⟩
  let [first,last,badId,swapped,short,extra,wrongKey,role,domain,projection,id,digestBad,
    optional,version,marks,writes,damaged,changed,relinked] ← pairs rest
    | throw (IO.userError "incomplete signed ballots rows")
  let check := BallotsRow.verify a code stage
  let one := BallotsRow.verifyChunk a code stage 1
  let bodies ← unpack (check #[first,last])
  let parsed ← unpack (one last)
  unless bodies.size == 2 && parsed.body.member == 1 && parsed.body.ballots.val.length == 2 &&
    (BallotsRow.codec.encode parsed.body == last.body) do throw (IO.userError "wrong signed report")
  refuse (check #[first]) "tally.rows"
  refuse (check #[first,last,last]) "tally.rows"
  refuse (check #[last,first]) "tally.input"
  refuse (check #[first,first]) "tally.input"
  for x in [badId,swapped] do refuse (one x) "tally.audit-id"
  for x in [short,extra] do refuse (one x) "tally.rows"
  for x in [wrongKey,role,domain,damaged,relinked] do refuse (one x) "row.signature"
  refuse (one projection) "row.public"
  refuse (one id) "row.id"
  refuse (one digestBad) "row.body-digest"
  for x in [optional,version] do refuse (one x) "encoding.shape"
  for x in [marks,writes] do refuse (one x) "schema.length"
  refuse (BallotsRow.verifyChunk a (fixed 7) stage 1 last) "row.id"
  refuse (BallotsRow.verifyChunk a code {stage with unit := fixed 7} 1 last) "tally.input"
  refuse (BallotsRow.verifyChunk a code {stage with chunks := #[#[ctRow 0],#[ctRow 1,ctRow 0]]} 1 last)
    "tally.audit-id"
  refuse (BallotsRow.verifyChunk a code stage 2 last) "tally.rows"
  refuse (BallotsRow.verifyChunk a code {stage with chunks := #[#[ctRow 0],#[#[(.empty,.empty)]]]} 1 last)
    "suite.element"
  let other ← unpack (one changed)
  let [before,_] := parsed.body.ballots.val | throw (IO.userError "wrong original")
  let [after,_] := other.body.ballots.val | throw (IO.userError "wrong changed report")
  unless before.auditId.val == after.auditId.val && before.marks.val.map (·.val) != after.marks.val.map (·.val) &&
    parsed.entry.id.val != other.entry.id.val do throw (IO.userError "incorrect signature boundary")
  IO.println "Ballots-row member signatures and audit IDs bind every supplied final ciphertext row in order."
