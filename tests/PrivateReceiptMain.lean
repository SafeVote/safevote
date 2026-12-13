import ReceiptWorlds
import SafeVote.Reconcile.ReceiptPacket
import SafeVote.BoundedInput

/-! Bounded binary driver for the private receipt trial. Only preparation
reads the four signed election records. -/
namespace PrivateReceiptMain
open SafeVote Profile

private def packetSize := 4292
private def recordLimit := 2 * 1024 * 1024
private def drawsPerWorld := 13
private def scalarBytes := 4 * drawsPerWorld * 32
private def prepareLimit := 64 + 4 * (4 + recordLimit) + scalarBytes
private def verifySize := 64 + 2 * 32 + packetSize + 10 * 64

private def chunks (bytes : Bytes) (start width count : Nat) : List Bytes :=
  (List.range count).map (fun i => bytes.extract (start + i*width) (start + (i+1)*width))

private def frame (raw : Bytes) (offset : Nat) : Check (Bytes × Nat) := do
  require (offset + 4 ≤ raw.size) "private.encoding"
  let start := offset + 4
  let size := num (raw.extract offset start)
  require (size ≤ recordLimit && start + size ≤ raw.size) "private.encoding"
  return (raw.extract start (start + size), start + size)

private def prepare (raw : Bytes) : Check Bytes := do
  let (recordA, pos) ← frame raw 64
  let (recordB, pos) ← frame raw pos
  let (withdrawnA, pos) ← frame raw pos
  let (withdrawnB, pos) ← frame raw pos
  require (pos + scalarBytes == raw.size) "private.encoding"
  let draws := (chunks raw pos 32 (4*drawsPerWorld)).map num
  require (draws.all (· < q)) "private.encoding"
  let pin := raw.extract 0 32
  let code := raw.extract 32 64
  let a ← ReceiptWorlds.read pin code recordA
  let b ← ReceiptWorlds.read pin code recordB
  let av ← ReceiptWorlds.read pin code withdrawnA
  let bv ← ReceiptWorlds.read pin code withdrawnB
  ReceiptWorlds.checkPair a b
  ReceiptWorlds.checkPair av bv
  ReceiptWorlds.checkWithdrawal a av
  ReceiptWorlds.checkWithdrawal b bv
  require ((← Reconcile.ReceiptPrivacy.derive) == Reconcile.ReceiptPrivacy.base) "private.base"
  let worlds := [a,b,av,bv]
  let samePrefix := draws.take 4
  let results ← worlds.zipIdx.mapM fun (world,i) =>
    Reconcile.ReceiptPrivacy.prepare pin code world.ballotDigests world.recordDigest world.returning world.voided
      (samePrefix ++ ((draws.drop (drawsPerWorld*i+4)).take (drawsPerWorld-4)))
  return join results

private def messages (raw : Bytes) : Check Bytes := do
  require (raw.size == 64 + packetSize) "private.encoding"
  let packet := raw.extract 64 raw.size
  return join (Reconcile.ReceiptPrivacy.messages (raw.extract 0 32) (raw.extract 32 64) packet)

private def verify (raw : Bytes) (withReceipt : Bool) : Check Bytes := do
  require (raw.size == verifySize + (if withReceipt then 32 else 0)) "private.encoding"
  let receipt := if withReceipt then some (raw.extract verifySize raw.size) else none
  let voided ← Reconcile.ReceiptPrivacy.check (raw.extract 0 32) (raw.extract 32 64)
    (raw.extract 128 (128 + packetSize)) (chunks raw 64 32 2) (chunks raw (128 + packetSize) 64 10) receipt
  return (if voided then "ok 0 0 0\n" else "ok 2 1 1\n").toUTF8

private def output : Check Bytes → IO UInt32
  | .ok bytes => do (← IO.getStdout).write bytes; return 0
  | .error reason => do IO.println ("refuse " ++ reason); return 1

def run (args : List String) : IO UInt32 := do
  let input ← IO.getStdin
  match args with
  | ["--prepare"] => output (prepare (← readRequest input prepareLimit))
  | ["--messages"] => output (messages (← readRequest input (64 + packetSize)))
  | ["--verify"] => output (verify (← readRequest input verifySize) false)
  | ["--receipt"] => output (verify (← readRequest input (verifySize + 32)) true)
  | _ => output (.error "private.encoding")

end PrivateReceiptMain

def main := PrivateReceiptMain.run
