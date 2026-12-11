import SafeVote.Format2.OpeningEvidence

/-! Isolate the opening scan with genuine readiness rows and an independent
    test canvass. This does not authenticate the combined roster or log. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid digest")

private def read (s : String) : IO Bytes := do
  let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
  return b

private def entry (b : Bytes) := unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ b)

private def signer (row record : Bytes) : Authorities.Signer :=
  ⟨⟨.of "mldsa65-p384",row⟩,⟨.of "mldsa65-p384-slh192s",record⟩⟩

def main : IO Unit := do
  let vectors ← IO.Process.run {cmd := "node",args := #["tests/opening-evidence-vectors.ts"]}
  let raw :: pin :: election :: pk :: rk :: rest ← (vectors.trimAscii.toString.splitOn "\n").mapM read
    | throw (IO.userError "missing authorities")
  let d ← unwrap (Definition.read ⟨1,2,2,1,0,17,false⟩ .test (← digest pin) raw)
  let a := {d.election.authorities with canvass := [signer pk rk], canvassThreshold := 1}
  let keys ← unwrap (ElectionContext.Keys.read 3 (point (power g 12))
    ([18,24,30].map fun x => point (power g x)))
  let code ← digest election
  let (ceremony, tail) := rest.splitAt 12
  let [one,b1,two,b2,again,b3,wrong,b4,early,eb,later,lb,ballot,covered,cb,
       z0,h0,z1,h1,z2,h2,z3,h3,z4,h4] := tail | throw (IO.userError "wrong evidence size")
  let check := OpeningEvidence.verify a code keys
  let prior := ceremony ++ [early,one]
  let entries := prior ++ [ballot,later,two]
  let bodies := [eb,b1,lb,b2]
  -- The second report signs the first fourteen entries, stopping just
  -- before an unsupported ballot header. That header consumes no body.
  let mixed ← unwrap (check entries bodies)
  unless mixed.zeros == [12,15] && mixed.ready.indices == [1,2] && mixed.ready.quorum &&
      mixed.rows.map Prod.snd == [b1,b2] do throw (IO.userError "wrong opening evidence order")
  let empty ← unwrap (check [] [])
  let reports ← unwrap (check (ceremony ++ [early]) [eb])
  let single ← unwrap (check [two] [b2])
  unless empty.zeros.isEmpty && !empty.ready.quorum && reports.zeros == [12] &&
      reports.rows.isEmpty && single.ready.indices == [2] && !single.ready.quorum do
    throw (IO.userError "optional evidence required or counted twice")
  refused (check (prior ++ [ballot,covered]) [eb,b1,cb]) "report.zero"
  refused (check [early] [eb]) "report.zero"
  refused (check (ceremony.reverse ++ [early]) [eb]) "report.zero"
  refused (check entries [eb,b1,lb]) "row.missing"
  refused (check [z0] []) "row.missing"
  refused (check entries (bodies ++ [b2])) "encoding.shape"
  refused (check entries [b1,eb,lb,b2]) "row.body-digest"
  refused (check [wrong] [b4]) "row.signature"
  refused (check [one,again] [b1,b3]) "proof.ready"
  refused (check [one,one] [b1,b1]) "row.duplicate"
  refused (check [z0,z0] [h0,h0]) "row.duplicate"

  let encode := LogEntry.codec.encode
  let e ← entry one
  let z ← entry z0
  let future := encode {e with version := 2}
  let futureZero := encode {z with version := 2}
  let skipped ← unwrap (check [future,two,futureZero] [b2])
  unless skipped.zeros.isEmpty && skipped.ready.indices == [2] do
    throw (IO.userError "unsupported version consumed evidence")
  refused (check [future] [b1]) "encoding.shape"
  refused (check [future,future] []) "row.duplicate"
  refused (check [encode {e with critical := true}] [b1]) "encoding.shape"
  refused (check [encode {z with critical := true}] [h0]) "encoding.shape"
  refused (check [encode {z with critical := true, version := 2}] []) "row.unknown-critical"
  refused (check [encode {e with rowType := .of "unknown", critical := true}] []) "row.unknown-critical"
  refused (check [encode {e with rowType := .of "credential"}] []) "encoding.shape"
  refused (check (entries ++ [.empty]) bodies) "encoding.truncated"

  let filler := (List.range 4096).map fun i =>
    encode {e with version := 2, id := ContestProof.digest (scalar i)}
  let _ ← unwrap (check filler [])
  refused (check (one :: filler) [b1]) "limits.exceeded"
  refused (check [] (List.replicate 128 b1)) "encoding.shape"
  refused (check [] (List.replicate 129 b1)) "limits.exceeded"
  let block : Bytes := ⟨Array.replicate (256 * 1024) 0⟩
  let limit := List.replicate 64 block
  refused (check limit []) "row.oversize"
  refused (check [] limit) "encoding.shape"
  refused (check (one :: limit) []) "limits.exceeded"
  refused (check [] (one :: limit)) "limits.exceeded"

  -- Charge through each zero report, even though all five statements
  -- cover at most four entries. 3274 + 3275 + 3276 + 3277 + 3282 = 16384.
  let before := ceremony ++ filler.take 3261 ++ [z0,z1,z2,z3]
  let delayed := fun n => before ++ (filler.drop 3261).take n ++ [z4]
  let signed := [h0,h1,h2,h3,h4]
  let exact ← unwrap (check (delayed 4) signed)
  unless exact.zeros == [3273,3274,3275,3276,3281] do throw (IO.userError "wrong charged positions")
  refused (check (delayed 5) signed) "limits.exceeded"
  let cap := 64 * 1024 * 1024
  unless OpeningEvidence.withinBudget 16384 cap && !OpeningEvidence.withinBudget 16384 (cap+1) do
    throw (IO.userError "wrong cumulative byte budget")
  IO.println "Opening evidence checked interleaved statements, supported rows and scan limits."
