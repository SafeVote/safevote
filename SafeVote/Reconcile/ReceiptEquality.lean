import SafeVote.Reconcile.ReceiptPacket
import SafeVote.Reconcile.ReceiptComposition

/-! Equality of the public and first-receipt views of the paired elections.
    The same prefix, signers, times, policy and output are held fixed.
    No evaluation of the unknown base logarithm is needed by the prover. -/
namespace SafeVote.Reconcile.ReceiptPrivacy
open Profile

private def matchMasks (k lastA recordA lastB recordB : Nat) : Coupling Masks :=
  let last := maskChange k lastA lastB
  let record := maskChange k recordA recordB
  let bit := maskChange k 0 1
  { forward := fun r => {r with last := last.forward r.last, record := record.forward r.record,
                                bit := bit.forward r.bit}
    backward := fun r => {r with last := last.backward r.last, record := record.backward r.record,
                                 bit := bit.backward r.bit}
    left := by intro r; simp only [Coupling.left]
    right := by intro r; simp only [Coupling.right] }

private theorem same_table {k : Nat} (hk : base = power g k)
    (a b lastA recordA lastB recordB : Nat) (r : Masks) :
    publish a b lastB recordB true ((matchMasks k lastA recordA lastB recordB).forward r) =
      publish a b lastA recordA false r := by
  simp only [publish, matchMasks, Bool.toNat, Bool.cond_true, Bool.cond_false, commit_change hk]

/-- The producer used by the binary driver. Uniform sampling from the full
    scalar field gives each tuple the same probability. A bijection matching
    the packet bytes therefore matches the probability of every output. -/
theorem equal_packets {k : Nat} (hk : base = power g k) (pin code : Bytes)
    (a b lastA recordA lastB recordB : Nat) (voided : Bool) :
    ∃ c : Coupling (Masks × Schnorr.Coins), ∀ z,
      produce pin code a b lastB recordB voided true (c.forward z).1 (c.forward z).2 =
      produce pin code a b lastA recordA voided false z.1 z.2 := by
  apply composeCoins _ _ (matchMasks k lastA recordA lastB recordB)
  intro r
  let s := (matchMasks k lastA recordA lastB recordB).forward r
  let t := publish a b lastA recordA false r
  let x := opening r voided false
  let y := opening s voided true
  have table : publish a b lastB recordB true s = t := same_table hk _ _ _ _ _ _ _
  have left : statement t voided false = Schnorr.publicValues x :=
    statement_publish a b lastA recordA false voided r
  have right : statement t voided true = Schnorr.publicValues y := by
    rw [← table, statement_publish]
  refine ⟨Schnorr.coinChange (context pin code t voided) x y, ?_⟩
  intro coins
  change issue pin code voided true (publish a b lastB recordB true s) y _ =
    issue pin code voided false t x coins
  rw [table]
  simp only [issue, left, right, ↓reduceIte, Bool.false_eq_true, Schnorr.witness_indistinguishable]

/-- Any fixed signing procedure can be applied to the five successive
    checkpoint pairs. Both views include the complete packet and signatures.
    The extended view also includes A's first tracker. -/
def view (pin code keys : Bytes) (sign : List Bytes → Bytes) (withReceipt : Bool)
    (packet : Bytes) : Bytes :=
  pin ++ code ++ keys ++ packet ++ sign (messages pin code packet) ++
    if withReceipt then tracker pin code packet else ByteArray.empty

theorem equal_views {k : Nat} (hk : base = power g k) (pin code : Bytes)
    (a b lastA recordA lastB recordB : Nat) (voided : Bool) :
    ∃ c : Coupling (Masks × Schnorr.Coins), ∀ z keys sign withReceipt,
      (produce pin code a b lastB recordB voided true (c.forward z).1 (c.forward z).2).map
        (view pin code keys sign withReceipt) =
      (produce pin code a b lastA recordA voided false z.1 z.2).map
        (view pin code keys sign withReceipt) := by
  obtain ⟨c,same⟩ := equal_packets hk pin code a b lastA recordA lastB recordB voided
  exact ⟨c, fun z _ _ _ => by rw [same]⟩

end SafeVote.Reconcile.ReceiptPrivacy
