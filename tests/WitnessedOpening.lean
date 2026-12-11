import SafeVote.Format2.WitnessedOpening

/-! Three independently signed checkpoints of one fresh test election.
    The same lock and ceremony precede all three snapshots. -/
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

def main : IO Unit := do
  let vectors ← IO.Process.run {cmd := "node", args := #["tests/generate-views.ts", "--witnessed-opening"]}
  let fields ← (vectors.trimAscii.toString.splitOn "\n").mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  let [raw,pin,code,head,leaf,credential,note,lockBody,
       c1,c2,s12,s21,f1,f2,lock,r1,z,r2,bc1,bc2,bs12,bs21,bf1,bf2,b1,bz,b2,note7,note8] := fields
    | throw (IO.userError "bad fixture fields")
  let d ← unwrap (Definition.read ⟨256,1024,2048,4294967295,0,16384⟩ .test (← digest pin) raw)
  let expected ← digest code
  let snapshot := fun (suffix : List Bytes) (checkpoint : Bytes) =>
    let rows := ([c1,c2,s12,s21,f1,f2,lock] ++ suffix).map fun b => RollPrefix.Row.mk b none
    Audit.Input.mk rows [bc1,bc2,bs12,bs21,bf1,bf2] checkpoint lockBody head [(leaf,credential)] []
  let audit := Audit.verify d expected
  let initial ← unwrap (audit (snapshot [] note7))
  let early ← unwrap (audit (snapshot [r1] note8))
  let full := snapshot [r1,z,r2] note
  let later ← unwrap (audit full)
  let noneYet ← unwrap (WitnessedOpening.verify initial [])
  let one ← unwrap (WitnessedOpening.verify early [b1])
  let check := WitnessedOpening.verify later
  let both ← unwrap (check [b1,bz,b2])
  unless noneYet.evidence.zeros.isEmpty && noneYet.evidence.ready.indices.isEmpty &&
      !noneYet.evidence.ready.quorum && one.evidence.zeros.isEmpty &&
      one.evidence.ready.indices == [1] && !one.evidence.ready.quorum &&
      both.evidence.zeros == [8] && both.evidence.ready.indices == [1,2] &&
      both.evidence.ready.quorum && both.evidence.rows.map Prod.snd == [b1,b2] do
    throw (IO.userError "wrong witnessed opening evidence")

  -- A body from a later checkpoint cannot make an earlier guardian ready.
  refused (WitnessedOpening.verify initial [b1]) "encoding.shape"
  refused (WitnessedOpening.verify early [b1,bz,b2]) "encoding.shape"
  refused (check [b1,bz]) "row.missing"
  refused (check [b2,bz,b1]) "row.body-digest"
  refused (check [b1,b2,bz]) "row.body-digest"
  refused (check [b1,bz,b2,b2]) "encoding.shape"

  -- Each statement is genuine. Changing their order, using the previous
  -- note, or changing the election pin must fail before checking bodies.
  refused (audit (snapshot [r2,z,r1] note)) "log.root"
  refused (audit {full with note := note8}) "log.root"
  refused (Audit.verify d (← digest pin) full) "lock.code"
  IO.println "Witnessed opening evidence checked empty, subthreshold and quorum snapshots."
