import SafeVote.BoundedInput
import SafeVote.Profile.Int4096
import SafeVote.Reconcile.HiddenCodec
import SafeVote.Reconcile.HiddenVerify
import SafeVote.Reconcile.HiddenProver
import SafeVote.Reconcile.HiddenStatement

/-! Binary test driver for the bounded private-selection profile. Only the
preparation path accepts exponents, ballot nonces, the schedule or proof coins. -/
namespace HiddenSelection
open SafeVote SafeVote.Profile SafeVote.Reconcile.Hidden

private inductive Preparation where
  | inventory | complete
  deriving BEq

private def Preparation.drawCount : Preparation → Nat
  | .inventory => 9
  | .complete => 107

private def Preparation.size (mode : Preparation) := 32 + 1 + mode.drawCount * 32
private def trustSize := 32 + 2 * 512 + 3 * 32 + 2 * 64
private def maxPacket := 32 + 2 * 512 + 1024 + 4 + 3 * 2048 + 2048 + 24 * 128

private def prepare (raw : Bytes) (mode : Preparation) : Check Bytes := do
  require (raw.size == mode.size) "private.encoding"
  let election := raw.extract 0 32
  let index := raw[32]!.toNat
  let some slots := schedules[index]? | throw "invalid-schedule"
  let draws := (List.range mode.drawCount).map fun i => num (raw.extract (33 + 32*i) (33 + 32*(i+1)))
  require (draws.all (fun s => 0 < s && s < q) && decide draws.Nodup) "private.coins"
  let reg :: tally :: a :: b :: c :: d :: e :: f :: assign :: rest := draws
    | throw "private.encoding"
  let registryKey := power g reg
  let tallyKey := power g tally
  let encrypt := int4096.lifted tallyKey
  let rows := [[encrypt a 0, encrypt b 1], [encrypt c 1, encrypt d 0], [encrypt e 0, encrypt f 1]]
  let inv : Inventory := {
    election, registryKey, tallyKey, rows
    assignment := int4096.lifted registryKey assign index }
  if mode == .inventory then return inventoryBytes inv
  let r₀ :: r₁ :: coins := rest | throw "private.encoding"
  let [left, right] ← candidate slots rows | throw "invalid-vector"
  let total := [left.times (encrypt r₀ 0), right.times (encrypt r₁ 0)]

  -- Slots 0/1 and 2/3 are the old/new grants of each voter. A present
  -- new grant supersedes its own old grant regardless of submission order.
  let expected := slots.zipIdx.filterMap fun (slot, i) =>
    if slot % 2 == 1 || !slots.contains (slot+1) then some i else none
  require (expected.length == 2 && (← selectedRows slots) == expected) "private.selection"
  -- Only ballot 1 marks the first column. Check the actual rerandomized
  -- ciphertexts using the private test key before publishing the packet.
  let yes := expected.count 1
  let opens := fun (ct : Cipher) (n : Nat) => ct.b == mul (power ct.a tally) (power g n)
  require ((total.zip [yes, 2-yes]).all fun (ct, n) => opens ct n) "private.tally"
  let secrets := [assign,r₀,r₁]
  let proof ← proveOr (proofContext inv total) (← statements inv total) index secrets coins
  return packetBytes ⟨inv, total, proof⟩

/-- Add one mark to the first encrypted total in an existing public packet. -/
private def changeTotal (raw : Bytes) : Check Bytes := do
  let packet ← readPacket raw
  return packetBytes {packet with total := packet.total.modify 0 fun ct => {ct with b := mul ct.b g}}

private def checkPublic (raw : Bytes) : Check Unit := do
  require (trustSize ≤ raw.size && raw.size ≤ trustSize + maxPacket) "private.encoding"
  let pins : Trust := {
    election := raw.extract 0 32
    registryKey := num (raw.extract 32 544)
    tallyKey := num (raw.extract 544 1056)
    registrar := raw.extract 1056 1088
    witness := raw.extract 1088 1120
    digest := raw.extract 1120 1152 }
  let signatures : Signatures := ⟨raw.extract 1152 1216, raw.extract 1216 trustSize⟩
  verify pins signatures (← readPacket (raw.extract trustSize raw.size))

def run (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  let emit (limit : Nat) (f : Bytes → Check Bytes) : IO UInt32 := do
    match f (← readRequest input limit) with
    | .ok packet => (← IO.getStdout).write packet; return 0
    | .error reason => IO.eprintln ("refuse " ++ reason); return 1
  match args with
  | ["--inventory"] => emit Preparation.inventory.size (prepare · .inventory)
  | ["--prepare"] => emit Preparation.complete.size (prepare · .complete)
  | ["--changed"] => emit maxPacket changeTotal
  | ["--verify"] =>
    match checkPublic (← readRequest input (trustSize + maxPacket)) with
    | .ok () => IO.println "ok"; return 0
    | .error reason => IO.println ("refuse " ++ reason); return 1
  | _ => IO.eprintln "expected --inventory, --prepare, --changed or --verify"; return 2

end HiddenSelection

def main := HiddenSelection.run
