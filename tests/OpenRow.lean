import SafeVote.Format2.MixRow

/-! Fresh signed two-of-three ceremony and guardian open-rows. The actual final
    ciphertexts are supplied, with one mark and one single-word slot per row. -/
open SafeVote SafeVote.Profile SafeVote.Format2 OpenRow

private def unpack {α} (v : Check α) : IO α := match v with
  | .ok x => pure x
  | .error e => throw (IO.userError e)

private def refuse {α} (v : Check α) (e : String) : IO Unit := match v with
  | .ok _ => throw (IO.userError s!"expected {e}")
  | .error actual => unless actual == e do throw (IO.userError s!"wanted {e}, got {actual}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "bad digest")

private def fixed (x : UInt8) : Digest := ⟨⟨Array.replicate 32 x⟩,by simp [ByteArray.size]⟩

private def fixtures : List Bytes → IO (List Attachment)
  | [] => pure []
  | e::b::c::d::rest => return ⟨e,b,#[c,d]⟩ :: (← fixtures rest)
  | _ => throw (IO.userError "incomplete attachment")

private def ctRow (r : Nat) : WriteInOpening.Row :=
  #[0,1].map fun t =>
    let nonce := 11 + r*2 + t
    let x := if t = 0 then 1 else (65+r)*256
    (point (power g nonce),point (power g (12*nonce+x)))

private def generate (flag : String) : IO (List Bytes) := do
  let generated ← IO.Process.run {cmd := "node", args := #["tests/generate-ceremony.ts",flag]}
  (generated.trimAscii.toString.splitOn "\n").mapM fun line => do
    let some b := Log.readBase64 line.toUTF8 | throw (IO.userError "bad base64")
    pure b

private def checkMix : IO Unit := do
  let raw :: pin :: _ :: _ :: rest ← generate "--mix-rows" | throw (IO.userError "missing definition")
  let d ← unpack (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  let (entries, tail) := rest.splitAt 12
  let (bodies, evidence) := tail.splitAt 12
  let roll :: expected :: attachments := evidence | throw (IO.userError "missing mix pins")
  let ceremony ← unpack (Ceremony.replay d ⟨12,6⟩ (entries.map fun e => ⟨e,none⟩) bodies)
  let code := ElectionContext.election (← digest pin) (← digest roll) ceremony.digest ceremony.keys
  unless code.val == expected do throw (IO.userError "wrong mix code")
  let [first,last,wrongKey,damaged,wrongPublic,wrongInput,short,repeated,unlinked,badElement] ← fixtures attachments
    | throw (IO.userError "missing signed mix rows")
  let trackers : List Digest := [fixed 5,fixed 6,fixed 7]
  let run := MixRow.readSignedStages d.election.authorities code
  let check := run (fixed 3) trackers 2
  let stages ← unpack (check [first,last])
  let [s,t] := stages.toList | throw (IO.userError "missing stage")
  let chunks := #[#[ctRow 0],#[ctRow 1,ctRow 2]]
  unless s.mixer == 1 && t.mixer == 2 && s.output.chunks == chunks && t.output.chunks == chunks &&
      s.proof == ⟨#[0xf0,0]⟩ && t.proof == ⟨#[0xf0,1]⟩ do
    throw (IO.userError "changed mix attachment")
  refuse (check [first]) "tally.mixers"
  refuse (check [first,repeated]) "tally.mixers"
  refuse (check [last,first]) "tally.input"
  refuse (check [first,unlinked]) "tally.input"
  refuse (check [first,badElement]) "suite.element"
  refuse (MixRow.authenticate d.election.authorities (fixed 9) first) "row.id"
  refuse (check [wrongInput,last]) "tally.input"
  refuse (check [short,last]) "tally.input"
  refuse (check [wrongPublic,last]) "row.public"
  for invalid in [wrongKey,damaged] do refuse (check [invalid,last]) "row.signature"
  refuse (run (fixed 9) trackers 2 [first,last]) "tally.unit"
  refuse (run (fixed 3) trackers.reverse 2 [first,last]) "tally.input"
  refuse (check [first,{last with chunks := last.chunks.reverse}]) "row.body-digest"
  refuse (check [{first with chunks := first.chunks.pop},last]) "row.missing"
  refuse (check [{first with body := last.body},last]) "row.body-digest"
  IO.println "Checked signed mix attachments, stage links, distinct mixers and ciphertext order."

def main : IO Unit := do
  checkMix
  let raw :: pin :: _ :: _ :: rest ← generate "--open-rows" | throw (IO.userError "missing definition")
  let d ← unpack (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  let (entries, tail) := rest.splitAt 12
  let (bodies, evidence) := tail.splitAt 12
  let roll :: expected :: attachments := evidence | throw (IO.userError "missing pins")
  let [one,two,three,wrongKey,wrongProof,damaged,short,wrongPublic] ← fixtures attachments
    | throw (IO.userError "missing signed rows")
  let stage : SuppliedStage := ⟨fixed 3,fixed 4,#[#[ctRow 0],#[ctRow 1,ctRow 2]]⟩
  let code ← digest expected
  let run := openText d ⟨12,6⟩ (entries.map fun e => ⟨e,none⟩) bodies (← digest roll)
  let slot := fun s k r => run code (fixed 2) s k r ⟨1,1,1⟩ 1 0
  for (k,r,name) in [(0,0,"A"),(1,0,"B"),(1,1,"C")] do
    let opened ← unpack (slot stage k r [three,one])
    unless opened.opened.name == some name do throw (IO.userError "wrong text")
  let forward ← unpack (slot stage 1 1 [one,three])
  unless forward.opened.name == some "C" do throw (IO.userError "different guardian order")
  for xs in [[one], [one,one], [one,two,three]] do refuse (slot stage 1 1 xs) "tally.quorum"
  for x in [wrongKey,damaged] do refuse (slot stage 1 1 [x,three]) "row.signature"
  refuse (slot stage 1 1 [wrongProof,three]) "proof.share"
  refuse (slot stage 1 1 [short,three]) "tally.quorum"
  refuse (slot stage 1 1 [wrongPublic,three]) "row.public"
  refuse (slot stage 1 1 [{one with chunks := one.chunks.swapIfInBounds 0 1},three]) "row.body-digest"
  refuse (slot stage 1 1 [{one with chunks := one.chunks.pop},three]) "tally.quorum"
  refuse (slot stage 1 1 [{one with body := one.body.push 0},three]) "row.body-digest"
  refuse (slot {stage with final := fixed 9} 1 1 [one,three]) "tally.input"
  refuse (slot {stage with unit := fixed 9} 1 1 [one,three]) "tally.input"
  refuse (slot {stage with chunks := #[#[ctRow 0],#[ctRow 2,ctRow 1]]} 1 1 [one,three]) "proof.share"
  refuse (run code (fixed 9) stage 1 1 ⟨1,1,1⟩ 1 0 [one,three]) "proof.share"
  refuse (run (fixed 9) (fixed 2) stage 1 1 ⟨1,1,1⟩ 1 0 [one,three]) "lock.code"
  IO.println "Recovered three text slots from exact signed guardian rows against the supplied final mix."
