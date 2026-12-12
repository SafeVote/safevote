import SafeVote.Reconcile
import SafeVote.Format2.AmendedTally

/-! Private binding between the checked roll, every admitted remote ballot,
    and a custodian's reconciliation inventory. -/
namespace SafeVote.Reconcile.ChannelBinding
open Format2

private def commitment (person : String) (salt : ByteArray) : ByteArray :=
  Profile.sha ("sv2/reg-commit".toUTF8.push 0 ++ Cbor.encode (.array [.bytes salt, .text person]))

abbrev Owners := Std.TreeMap ByteArray Elector

/-- Consume one opening and one elector for every authenticated leaf, including nonvoters. -/
def registrations (leaves : List Roll.Leaf) (roll : List Elector)
    (openings : List (String × ByteArray)) : Except String Owners := do
  unless leaves.length == openings.length && leaves.length == roll.length do
    throw "channel.registration"
  let mut pending : Std.TreeMap ByteArray String := ∅
  let mut salts : Std.TreeSet ByteArray := ∅
  for (person, salt) in openings do
    unless salt.size == 32 && !salts.contains salt do throw "channel.registration"
    let target := commitment person salt
    if pending.contains target then throw "channel.registration"
    pending := pending.insert target person
    salts := salts.insert salt
  let mut people : Std.TreeMap String Elector := ∅
  for elector in roll do
    if people.contains elector.person then throw "channel.registration"
    people := people.insert elector.person elector
  let mut owners : Owners := ∅
  for leaf in leaves do
    let some person := pending[leaf.regCommit.val]? | throw "channel.registration"
    let some elector := people[person]? | throw "channel.registration"
    unless elector.district == leaf.unitId.val && elector.style == leaf.styleId.val &&
        !owners.contains leaf.handle.val do throw "channel.registration"
    pending := pending.erase leaf.regCommit.val
    people := people.erase person
    owners := owners.insert leaf.handle.val elector
  return owners

/-- Fields authenticated or opened by the public record. Grant windows, review,
    receipt times and eligibility remain separate private inputs. -/
structure Remote where
  election : String
  tracker : String
  person : String
  district : String
  style : String
  credential : String
  revision : Nat
  deriving DecidableEq

def inventory (batch : Batch) : List Remote :=
  (batch.rows.filter fun r => r.channel == .remote).map fun r =>
    ⟨r.election, r.id, r.person, r.district, r.style, r.token, r.serial⟩

def admitted (election : String) (owners : Owners) (r : AmendedScan.Receipt) :
    Except String Remote := do
  let some elector := owners[r.header.handle.val]? | throw "channel.inventory"
  unless elector.style == r.header.styleId.val do throw "channel.inventory"
  return ⟨election, Hash.Sha256.Hex.encode r.tracker.val, elector.person, elector.district,
    r.header.styleId.val, Hash.Sha256.Hex.encode r.header.credentialId.val, r.header.revision.toNat⟩

private def ordered (rows : List Remote) :=
  rows.mergeSort fun a b => decide (a.tracker ≤ b.tracker)

def check {mode pin code} (view : AmendedTally.View mode pin code) (batch : Batch)
    (openings : List (String × ByteArray)) : Except String Owners := do
  let election := Hash.Sha256.Hex.encode code.val
  unless batch.plan.election == election do throw "channel.election"
  let audit := view.closed.audit
  let owners ← registrations (audit.index.roster.map fun r => r.leaf) batch.plan.roll openings
  let receipts ← audit.receipts.mapM (admitted election owners)
  if ordered receipts = ordered (inventory batch) then return owners else throw "channel.inventory"

/-- Successful comparison accounts for every remote return, including each superseded revision,
    with its opened owner, district, style and exact signing credential. -/
theorem check_complete {mode pin code} {view : AmendedTally.View mode pin code} {batch : Batch}
    {openings : List (String × ByteArray)} {owners : Owners}
    (ok : check view batch openings = .ok owners) :
    ∃ receipts,
      registrations (view.closed.audit.index.roster.map fun r => r.leaf) batch.plan.roll openings =
        .ok owners ∧
      view.closed.audit.receipts.mapM (admitted (Hash.Sha256.Hex.encode code.val) owners) =
        .ok receipts ∧ receipts.Perm (inventory batch) := by
  unfold check at ok
  dsimp only at ok
  split at ok
  · obtain ⟨map, matched, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨receipts, complete, ok⟩ := Profile.Checked.bind_ok.mp ok
    split at ok
    · rename_i equal
      have same : map = owners := Profile.Checked.pure_ok.mp ok
      subst map
      exact ⟨receipts, matched, complete,
        (List.mergeSort_perm receipts _).symm.trans (show (ordered receipts).Perm _ by
          rw [equal]; exact List.mergeSort_perm _ _)⟩
    · cases ok
  · cases ok

/-- Only an elector with an admitted remote ballot displaced by a different
    channel should have a current handle bar for that reason. -/
def rulingsMatch {mode pin code} (view : AmendedTally.View mode pin code) (batch : Batch)
    (owners : Owners) : Bool :=
  let remote := (inventory batch).map Remote.person
  let elsewhere := ((effective batch).filter fun r => r.channel != .remote).map Return.person
  owners.toList.all fun (handle, elector) =>
    let displaced := remote.contains elector.person && elsewhere.contains elector.person
    let ruling := Canvass.effective view.closed.schedule.decisions handle none
    match ruling with
    | some d => (d.reason == "reason.other-channel") == displaced &&
        (!displaced || d.status == "not-counted")
    | none => !displaced

end SafeVote.Reconcile.ChannelBinding
