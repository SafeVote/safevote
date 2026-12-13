import CurveRows.FinalCount
import CurveRows.Witness
import CurveRows.Ballot
import CurveRows.Lock
import SafeVote.Format2.CurveCeremony

/-! The same two guardians, authorities and voter take part in two signed
    histories. Only the suite changes in the definition. Both counts extend
    the history witnessed after the first ballot and its linked affidavit. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

private def replay (c : Context) (raw : Bytes) (budget : Ceremony.Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) : Check CurveCeremony.Result := do
  if c.curve then
    let d ← Definition.readCurveDraft c.pin raw
    return ← CurveCeremony.replay d budget rows bodies
  let d ← Definition.read Definition.profileCaps .test c.pin raw
  let r ← Ceremony.replay d budget rows bodies
  return ⟨r.guardianRecord,r.digest,r.keys.jointBytes,r.keys.shareBytes,r.entries⟩

private def history (c : Context) : IO (List RollPrefix.Row) := do
  let mut entries ← c.get "ceremony-entries"
  for label in ["lock", "ballot-header", "affidavit-commit"] do
    let [entry,_] ← c.get label | throw (IO.userError s!"missing {label}")
    entries := entries ++ [entry]
  return entries.map fun wire => ⟨wire,none⟩

private def connected (c other : Context) : IO Unit := do
  let [raw,_,_,_,x,y,_] ← c.get "context" | throw (IO.userError "missing election context")
  let rows ← history c
  let bodies ← c.get "ceremony-bodies"
  let run := replay c raw
  let budget : Ceremony.Budget := ⟨6,4⟩
  let r ← IO.ofExcept (run budget rows bodies)
  unless r.entries == (← c.get "ceremony-entries") && r.digest == c.ceremony &&
      r.joint == c.joint && r.shares == [x,y] do
    throw (IO.userError "ceremony outputs differ from the locked election inputs")
  refused (run ⟨5,4⟩ rows bodies) "limits.exceeded"
  refused (run ⟨6,3⟩ rows bodies) "limits.exceeded"
  refused (run budget rows (bodies.take 5)) "ceremony.incomplete"
  refused (run budget rows (bodies ++ [raw])) "ceremony.incomplete"
  let swappedRows := (rows.take 2).reverse ++ rows.drop 2
  let swappedBodies := (bodies.take 2).reverse ++ bodies.drop 2
  refused (run budget swappedRows swappedBodies) "ceremony.incomplete"
  refused (run budget (← history other) (← other.get "ceremony-bodies")) "row.id"
  lock c
  ballot c
  witness c rows
  finalCount c other r rows

def admission : IO Unit := do
  let [a,b] ← contexts "tests/fixtures/curve-admission.txt"
    "00ffe8d9a65a6172c471176a75359a03416c55e9e0d86e5a1126efe4d93e0080"
    | throw (IO.userError "expected both suites")
  let raw :: _ ← a.get "context" | throw (IO.userError "missing integer definition")
  let curve :: _ ← b.get "context" | throw (IO.userError "missing curve definition")
  let ordinary ← IO.ofExcept (Definition.read Definition.profileCaps .test a.pin raw)
  let .array fields := ordinary.value | throw (IO.userError "invalid integer definition")
  unless Cbor.encode (.array (fields.set 1 (.text "sv2-p384-sha512"))) == curve do
    throw (IO.userError "definitions differ outside their suite field")
  connected a b
  connected b a
  IO.println "Both witnessed elections counted one ballot as [1,0]. Rejected wrong counts, proofs, quorums and suite substitutions."

end CurveRows
