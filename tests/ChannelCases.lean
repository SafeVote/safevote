import SafeVote.Reconcile.PrivateEvidence
import SafeVote.Format2.TallyReport

/-! Private test inputs for the signed channel scenarios. All cases share
one verified remote record. Its ciphertexts and the private books stay local. -/
namespace ChannelCases
open SafeVote SafeVote.Format2 SafeVote.Reconcile SafeVote.Reconcile.Selection

private def digest (s : String) : IO Digest := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid digest")
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "incorrect digest length")

def checked {α : Type} : Except String α → IO α
  | .ok a => pure a
  | .error reason => throw (IO.userError reason)

private def label : Channel → String
  | .remote => "remote" | .mail => "mail" | .inPerson => "in-person"
  | .backup => "backup" | .provisional => "provisional"

def nonremote (election person : String) (ch : Channel) (serial : Nat) : Submission :=
  let name := label ch
  let mark := Profile.power Profile.g (channels.idxOf ch * 2 + serial)
  ⟨⟨election, name ++ "-" ++ toString serial, person, "ward", "west", ch,
    name ++ "-grant", 10, serial, 10 + serial⟩, [⟨Profile.g,mark⟩,⟨Profile.g,1⟩]⟩

def certificate (line : String) : IO (PrivateEvidence.Pin × Profile.Bytes) := do
  let [key,hash,signature] := line.splitOn " " | throw (IO.userError "invalid source")
  let some sig := Hash.Sha256.Hex.decode? signature | throw (IO.userError "invalid signature")
  return (⟨(← digest key).val,(← digest hash).val⟩,sig)

private def witness (ch : Channel) (line : String) : IO ChannelInventory.Witness := do
  let (p,sig) ← certificate line
  return ⟨ch,p.publicKey,p.finalDigest,sig⟩

structure Case {pin code : Digest} (view : TallyReport.View .test pin code) where
  anchor : WitnessedSelection.Head
  snapshot : Snapshot
  claim : Claim
  offices : List ChannelInventory.Witness
  pins : PrivateEvidence.Books PrivateEvidence.Pin
  signatures : PrivateEvidence.Books Profile.Bytes
  priority : Nat
  sparse : Bool
  recordDigest : Profile.Bytes
  evidence : PrivateEvidence.Checked view.closed anchor offices pins signatures snapshot claim

def Case.jointKey {pin code : Digest} {view : TallyReport.View .test pin code} (_ : Case view) : Nat :=
  view.closed.admitted.result.keys.joint

structure Loaded where
  pin : Digest
  code : Digest
  view : TallyReport.View .test pin code
  anchor : WitnessedSelection.Head
  remote : Snapshot
  cases : List (Case view)

private def loadCases {pin code : Digest} (view : TallyReport.View .test pin code)
    (recordDigest : Profile.Bytes) (anchor : WitnessedSelection.Head)
    (remote : Snapshot) (person : String) (slots : List Nat) (officeFile authorityFile : String) :
    IO (List (Case view)) := do
  let lines ← IO.FS.lines ("tests/fixtures/" ++ officeFile)
  let books ← IO.FS.lines ("tests/fixtures/" ++ authorityFile)
  unless lines.size == 5 * slots.length && books.size == 3 * slots.length do
    throw (IO.userError "wrong number of signed channel cases")
  slots.zipIdx.mapM fun (slot, i) => do
    let [rotation, layout, verdict, expected] := lines[i*5]!.splitOn " "
      | throw (IO.userError "invalid channel scenario")
    let first := slot / 3
    let sparse := slot % 3 == 1
    let approve := slot % 3 != 2
    unless rotation == toString first && layout == (if sparse then "sparse" else "full") &&
        verdict == (if approve then "accept" else "reject") do
      throw (IO.userError "unexpected channel scenario")
    let offices := ChannelInventory.offices
    let order := channels.drop first ++ channels.take first
    let election := remote.plan.election
    let extraGrants := offices.map fun ch =>
      {token := label ch ++ "-grant", person, channel := ch, since := 10, untilTime := 20 : Grant}
    let plan := {remote.plan with precedence := order, grants := remote.plan.grants ++ extraGrants}
    let officeRows := offices.flatMap fun ch =>
      if sparse && (ch == .backup || ch == .provisional) then []
      else if ch == .mail then [nonremote election person ch 1, nonremote election person ch 2]
      else [nonremote election person ch 1]
    let reviews := if sparse then [] else ["a","b"].map fun reviewer =>
      {election, ballot := "provisional-1", person, reviewer, approve,
       reason := "checked" : Review}
    let s := {remote with submissions := remote.submissions ++ officeRows, plan, reviews}
    let some winner := s.submissions.find? (fun a => a.row.id == expected)
      | throw (IO.userError "missing independent expected winner")
    let c : Claim := ⟨s,[expected],winner.vector⟩
    let sources ← offices.zipIdx.mapM fun (ch, j) => witness ch lines[i*5+j+1]!
    let (roll,r) ← certificate books[i*3]!
    let (grants,g) ← certificate books[i*3+1]!
    let (receipts,t) ← certificate books[i*3+2]!
    let pins : PrivateEvidence.Books PrivateEvidence.Pin := ⟨roll,grants,receipts⟩
    let signatures : PrivateEvidence.Books Profile.Bytes := ⟨r,g,t⟩
    let evidence ← checked (PrivateEvidence.verify view.closed anchor sources pins signatures s c)
    return ⟨anchor,s,c,sources,pins,signatures,first,sparse,recordDigest,evidence⟩

/-- Read and authenticate the remote record once. Returning a case requires
all three private authority books and all four independent office closes. -/
private def loadSet (slots : List Nat) (officeFile authorityFile : String) : IO Loaded := do
  let dir := "examples/sv2/rehearsal/"
  let definition := (← IO.FS.readFile (dir ++ "definition.txt")).trimAscii.toString
  let election := (← IO.FS.readFile (dir ++ "election.txt")).trimAscii.toString
  let code ← digest election
  let pin ← digest definition
  let record ← IO.FS.readBinFile (dir ++ "record.svt")
  let view ← checked (TallyReport.read .test pin code record)
  let root ← digest "979643109c7f0609ae1f42773251e18b958e312eb648b22c642ac8ddbd082365"
  let anchor : WitnessedSelection.Head := ⟨12,root.val⟩
  let [first,last] := view.base.snapshot.ballots | throw (IO.userError "expected two admissions")
  let [contest] := view.definition.election.contests | throw (IO.userError "expected one contest")
  let [a] := first.parts | throw (IO.userError "missing first vector")
  let [b] := last.parts | throw (IO.userError "missing last vector")
  -- Independently fixed identifiers from positions 7 and 9, across the
  -- credential change at 8. Only the ciphertexts are read from the parts.
  let person := "00000000000000000000000000000000000000000000000000000000000004d2"
  let k := "fe5b94a651c566a8834c748ae1e1fc16468bffcc0ebdde2f60aabcbe5ecc146e"
  let l := "dbaa518bfcfbca34c2393549d8d45b0293a190f45d0f159ab8011b4c2a332353"
  let id1 := "539081ca6b6c4fd5f8cf14ff2c6e3901b77d4a8b6baf7fb00546f757daa5ece1"
  let id2 := "f1c02b157f54a1550a895abc6fbf9eb2b0539a3c2904ec903e13645356cbe42e"
  let plan : Plan :=
    ⟨election, "priority", 10, 20, [.remote, .mail, .inPerson, .backup, .provisional],
     ["a","b"], [⟨person,"ward","west",true⟩],
     [⟨k,person,.remote,10,15⟩, ⟨l,person,.remote,15,20⟩]⟩
  let old : Submission := ⟨⟨election,id1,person,"ward","west",.remote,k,10,1,11⟩,
    ← checked (SumAggregate.read contest.shape a)⟩
  let new : Submission := ⟨⟨election,id2,person,"ward","west",.remote,l,15,2,16⟩,
    ← checked (SumAggregate.read contest.shape b)⟩
  let s : Snapshot := ⟨definition,"ward","west",2,plan,[old,new],[]⟩
  return ⟨pin,code,view,anchor,s,← loadCases view (Profile.sha record) anchor s person slots officeFile authorityFile⟩

/-- The seven cases used by the original witnessed-selection driver. Each
slot indexes the corresponding priority and review in the full catalogue. -/
def load : IO Loaded :=
  loadSet [0, 3, 6, 9, 12, 13, 14] "channel-inventories.txt" "private-channel-evidence.txt"

/-- For each of the five priorities, check the full accepted, sparse, and full
rejected cases in that order, including fresh authentication of every book. -/
def catalogue : IO Loaded :=
  loadSet (List.range 15) "channel-catalogue.txt" "private-catalogue.txt"

end ChannelCases
