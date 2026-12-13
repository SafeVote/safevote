import SafeVote.Profile.Crypto
import SafeVote.Sig.Ed25519

/-! Synthetic receipt checkpoint messages for the fixed 4,292-byte public packet.
The two signers authenticate distinct role-tagged digests at each checkpoint. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

def tracker (pin code packet : Bytes) : Bytes :=
  sha ("SafeVote/PRIV-01/v1/receipt".toUTF8 ++ pin ++ code ++ word 7 ++ packet.extract 0 1024)

private def checkpoint (pin code : Bytes) (size role : Nat) (bytes : Bytes) : Bytes :=
  sha ("SafeVote/PRIV-01/v1/checkpoint".toUTF8 ++ pin ++ code ++ word size ++ word role ++
    word (1800000000 + size + role) ++ bytes)

private def checkpoints : List (Nat × Nat) :=
  [(8,1024), (9,2048), (10,3072), (12,4100), (13,4292)]

def messages (pin code packet : Bytes) : List Bytes :=
  checkpoints.flatMap fun (size,stop) =>
    let bytes := packet.extract 0 stop
    [checkpoint pin code size 0 bytes, checkpoint pin code size 1 bytes]

/-- Reject malformed dimensions before matching each signature to its role and digest. -/
def checkSignatures (keys signatures messages : List Bytes) : Check Unit := do
  let [first, second] := keys | throw "private.signature"
  require (first.size == 32 && second.size == 32 && first != second &&
    signatures.length == 10 && messages.length == 10 &&
    signatures.all (fun s => s.size == 64) && messages.all (fun m => m.size == 32)) "private.signature"
  let roles := (List.replicate 5 [first, second]).flatten
  require ((roles.zip (messages.zip signatures)).all fun (key, msg, sig) =>
    Sig.Ed25519.verify key msg sig) "private.signature"

theorem tracker_prefix (pin code : Bytes) {left right : Bytes}
    (same : left.extract 0 1024 = right.extract 0 1024) :
    tracker pin code left = tracker pin code right := by
  simp only [tracker, same]

/-- Subsequent public rows cannot change a saved tracker or either role's
    message at checkpoints 8 and 9. -/
theorem early_prefix (pin code : Bytes) {left right : Bytes}
    (same : left.extract 0 2048 = right.extract 0 2048) :
    tracker pin code left = tracker pin code right ∧
    (messages pin code left).take 4 = (messages pin code right).take 4 := by
  have first := congrArg (fun bytes : Bytes => bytes.extract 0 1024) same
  simp only [ByteArray.extract_extract, Nat.zero_add, Nat.min_eq_left (by decide : 1024 ≤ 2048)] at first
  refine ⟨tracker_prefix pin code first, ?_⟩
  change [checkpoint pin code 8 0 (left.extract 0 1024), checkpoint pin code 8 1 (left.extract 0 1024),
    checkpoint pin code 9 0 (left.extract 0 2048), checkpoint pin code 9 1 (left.extract 0 2048)] = _
  rw [first, same]
  rfl

end SafeVote.Reconcile.ReceiptPrivacy
