import ChannelCases
import SafeVote.Reconcile.ChannelSources
import SafeVote.Reconcile.ChannelVectors
import SafeVote.Reconcile.ChannelSeal

/-! Private input controls for the worked five-channel election. The output is
the original and three changed sets of encrypted source labels. These four
private test outputs share the original eight nonces to isolate each change. -/
namespace ChannelFaults
open SafeVote SafeVote.Format2 SafeVote.Reconcile SafeVote.Reconcile.Selection
open Profile (Bytes)

private def omittedMail (s : Snapshot) (selected : List String) : IO Snapshot := do
  let [older,newer] := ChannelInventory.rows s .mail | throw (IO.userError "expected two mail returns")
  unless older.row.person == newer.row.person && older.row.serial < newer.row.serial &&
      !selected.contains older.row.id do throw (IO.userError "expected the superseded mail return")
  let without := {s with submissions := s.submissions.erase older}
  let batch ← ChannelCases.checked (Reconcile.check without.plan (without.submissions.map Submission.row) without.reviews)
  unless (winners without batch).map (fun a => a.row.id) == selected do
    throw (IO.userError "omitting the older mail return changed the winner")
  return without

private def changedGrant (s : Snapshot) : IO Snapshot := do
  let first :: second :: more := s.plan.grants | throw (IO.userError "missing remote grant pair")
  unless first.channel == .remote && second.channel == .remote && first.untilTime == second.since &&
      first.since + 1 < first.untilTime do throw (IO.userError "expected adjacent remote grants")
  let grants := {first with untilTime := first.untilTime - 1} :: second :: more
  return {s with plan := {s.plan with grants}}

private def changedRuling (s : Snapshot) (sparse : Bool) : IO Snapshot := do
  if sparse then
    unless s.reviews.isEmpty && (ChannelInventory.rows s .provisional).isEmpty do
      throw (IO.userError "expected empty provisional book")
    let [person] := s.plan.roll | throw (IO.userError "expected one voter")
    let reviewer :: _ := s.plan.reviewers | throw (IO.userError "missing reviewer")
    let review : Review := ⟨s.plan.election,"provisional-1",person.person,reviewer,true,"checked"⟩
    return {s with reviews := [review]}
  let first :: other := s.reviews | throw (IO.userError "expected a provisional ruling")
  unless (ChannelInventory.rows s .provisional).any (fun a => a.row.id == first.ballot) do
    throw (IO.userError "missing provisional return for ruling")
  return {s with reviews := {first with approve := !first.approve} :: other}

/-- Recompute only the private book digests. Keep the original keys and exact
signatures, so the supplied signatures still authenticate the original books. -/
private def changedLabels {pin code : Digest} {view : TallyReport.View .test pin code}
    (c : ChannelCases.Case view) (s : Snapshot) : List Bytes :=
  let offices := c.offices.map fun w =>
    {w with finalDigest := ChannelInventory.digest c.anchor s w.channel}
  let repin := fun (p : PrivateEvidence.Pin) book =>
    {p with finalDigest := PrivateEvidence.digest c.anchor s book}
  let pins : PrivateEvidence.Books PrivateEvidence.Pin :=
    ⟨repin c.pins.roll .roll,repin c.pins.grants .grants,repin c.pins.receipts .receipts⟩
  ChannelProof.sourceLabels c.recordDigest c.anchor s offices pins c.signatures

def faults {pin code : Digest} {view : TallyReport.View .test pin code}
    (c : ChannelCases.Case view) (key : Nat) (coins : List Nat) : IO Bytes := do
  let baseline := changedLabels c c.snapshot
  let checkedLabels := ChannelProof.validatedLabels c.recordDigest c.anchor c.snapshot c.offices c.pins
    c.signatures c.evidence
  unless baseline == checkedLabels do throw (IO.userError "original private labels differ from verified inputs")
  let original ← ChannelCases.checked (ChannelProof.sealLabels key baseline coins)
  let originalBytes := Profile.join (original.map Profile.Cipher.bytes)
  unless originalBytes.size == 8192 do throw (IO.userError "incorrect baseline ciphertext width")
  let scenarios : List (Snapshot × String × List Nat) := [
    (← omittedMail c.snapshot c.claim.ids, "unwitnessed-receipts", [1,7]),
    (← changedGrant c.snapshot, "unwitnessed-grants", [6]),
    (← changedRuling c.snapshot c.sparse, "unwitnessed-channel", [4])]
  let mut out := originalBytes
  for (s,expected,indices) in scenarios do
    unless s != c.snapshot do throw (IO.userError "private source was unchanged")
    match PrivateEvidence.verify view.closed c.anchor c.offices c.pins c.signatures s
        {c.claim with inventory := s} with
    | .ok _ => throw (IO.userError ("accepted private fault: " ++ expected))
    | .error code => unless code == expected do throw (IO.userError ("unexpected refusal: " ++ code))
    let labels := changedLabels c s
    let differences := (List.range 8).filter fun j => labels[j]? != baseline[j]?
    unless labels.length == 8 && differences == indices do throw (IO.userError "wrong changed source labels")
    let sealed ← ChannelCases.checked (ChannelProof.sealLabels key labels coins)
    let changed := (List.range 8).filter fun j => sealed[j]? != original[j]?
    unless changed == indices && sealed.map (·.a) == original.map (·.a) do
      throw (IO.userError "source ciphertext changes do not match the private fault")
    let bytes := Profile.join (sealed.map Profile.Cipher.bytes)
    unless bytes.size == 8192 do throw (IO.userError "incorrect source ciphertext width")
    out := out ++ bytes
  return out

end ChannelFaults
