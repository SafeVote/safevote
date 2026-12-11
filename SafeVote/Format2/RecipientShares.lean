import SafeVote.Format2.Definition
import SafeVote.Format2.CeremonyPairs
import SafeVote.Format2.OpenedShare

/-! # One test guardian's complete incoming ceremony exchange (§§9.2–9.3)

Verify every other guardian's commitment, signed delivery and supplied opening
against one recipient commitment. Only public row IDs leave this check.
The opener is a test assumption, not an HPKE implementation. This local check
does not establish agreement with the entire public transcript or sign a final. -/

namespace SafeVote.Format2.RecipientShares
open Profile

structure Delivery where
  commit : CeremonyCommit.Evidence
  share : CeremonyShare.Evidence
  wrapped : Bytes

structure Receipt where
  sender : UInt64
  commitId : Digest
  shareId : Digest

def senders (n j : Nat) : List Nat := (List.range' 1 n).erase j

theorem mem_senders {n i j : Nat} :
    i ∈ senders n j ↔ 1 ≤ i ∧ i ≤ n ∧ i ≠ j := by
  have ids : (List.range' 1 n).Nodup := List.nodup_range'
  simp only [senders, ids.mem_erase_iff, List.mem_range'_1]
  omega

variable {pin : Digest} {a : Authorities.Block} {j : UInt64} {re : CeremonyCommit.Evidence}

/-- The opening witness occurs only in a proposition. A step binds the
    receipt to the exact two entries that supplied the checked bodies. -/
inductive Trace (recipient : CeremonyCommit.Checked 1 pin a j re) (opener : OpenedShare.Opener) :
    List Nat → List Delivery → List Receipt → Prop where
  | nil : Trace recipient opener [] [] []
  | cons {i : Nat} {x : Delivery} {later deliveries receipts}
      (sender : CeremonyCommit.Checked 1 pin a i.toUInt64 x.commit)
      (share : CeremonyShare.Checked 1 pin a i.toUInt64 j x.share)
      (opened : OpenedShare.Checked sender recipient share x.wrapped opener)
      (index : share.body.sender.toNat = i)
      (rest : Trace recipient opener later deliveries receipts) :
      Trace recipient opener (i :: later) (x :: deliveries)
        (⟨share.body.sender, x.commit.entry.id, x.share.entry.id⟩ :: receipts)

structure Checked (recipient : CeremonyCommit.Checked 1 pin a j re)
    (deliveries : List Delivery) (opener : OpenedShare.Opener) where
  private mk ::
  recipientId : Digest
  receipts : List Receipt
  recipientBound : recipientId = re.entry.id
  trace : Trace recipient opener (senders a.guardians.length j.toNat) deliveries receipts

private def scan (recipient : CeremonyCommit.Checked 1 pin a j re)
    (all : List Delivery) (opener : OpenedShare.Opener)
    (expected : List Nat) (remaining : List Delivery) (acc : List Receipt)
    (fits : ∀ i ∈ expected, i < 2^64)
    (extend : ∀ tail, Trace recipient opener expected remaining tail →
      Trace recipient opener (senders a.guardians.length j.toNat) all (acc.reverse ++ tail)) :
    Check (Checked recipient all opener) :=
  match expected, remaining with
  | [], [] =>
    .ok ⟨re.entry.id, acc.reverse, rfl, by simpa only [List.append_nil] using extend [] .nil⟩
  | i :: later, x :: rest =>
    match CeremonyCommit.verifyWith 1 pin a recipient.valid i.toUInt64 x.commit with
    | .error code => .error code
    | .ok sender =>
      match CeremonyShare.verifyWith 1 pin a recipient.valid i.toUInt64 j x.share with
      | .error code => .error code
      | .ok share =>
        match OpenedShare.verify sender recipient share x.wrapped opener with
        | .error code => .error code
        | .ok opened =>
          let receipt : Receipt := ⟨share.body.sender, x.commit.entry.id, x.share.entry.id⟩
          scan recipient all opener later rest (receipt :: acc)
            (fun k h => fits k (List.mem_cons_of_mem _ h)) fun tail trace => by
              rw [List.reverse_cons, List.append_assoc, List.singleton_append]
              apply extend
              refine .cons sender share opened ?_ trace
              rw [share.ordered.1, Nat.toUInt64_eq, UInt64.toNat_ofNat',
                Nat.mod_eq_of_lt (fits i List.mem_cons_self)]
  | _, _ => .error "ceremony.incomplete"

/-- The pinned test definition supplies the roster. Stop at the first
    unrequested item before performing any batch signature checks. -/
def verify {caps : Definition.Caps} {raw : Bytes} (d : Definition.Checked caps .test pin raw)
    (recipient : CeremonyCommit.Checked 1 pin d.election.authorities j re)
    (deliveries : List Delivery) (opener : OpenedShare.Opener) :
    Check (Checked recipient deliveries opener) :=
  let n := d.election.authorities.guardians.length
  if (deliveries.take n).length = n - 1 then
    scan recipient deliveries opener (senders n j.toNat) deliveries [] (by
      intro i mem
      have bound : n.toUInt64.toNat < 2^64 := UInt64.toNat_lt _
      have count : n.toUInt64.toNat = n := recipient.count
      rw [count] at bound
      exact Nat.lt_of_le_of_lt (mem_senders.mp mem).2.1 bound) (fun _ h => h)
  else .error "ceremony.incomplete"

variable {recipient : CeremonyCommit.Checked 1 pin a j re} {deliveries : List Delivery}
    {opener : OpenedShare.Opener}

theorem Checked.order (c : Checked recipient deliveries opener) :
    c.receipts.map (fun r => r.sender.toNat) = senders a.guardians.length j.toNat := by
  suffices ∀ {indices xs rs}, Trace recipient opener indices xs rs →
      rs.map (fun r => r.sender.toNat) = indices from this c.trace
  intro indices xs rs trace
  induction trace with
  | nil => rfl
  | cons _ _ _ index _ ih => simp only [List.map_cons, index, ih]

theorem Checked.identifiers (c : Checked recipient deliveries opener) :
    c.receipts.map (fun r => (r.commitId, r.shareId)) =
      deliveries.map (fun x => (x.commit.entry.id, x.share.entry.id)) := by
  suffices ∀ {indices xs rs}, Trace recipient opener indices xs rs →
      rs.map (fun r => (r.commitId, r.shareId)) =
        xs.map (fun x => (x.commit.entry.id, x.share.entry.id)) from this c.trace
  intro indices xs rs trace
  induction trace with
  | nil => rfl
  | cons _ _ _ _ _ ih => simp only [List.map_cons, ih]

/-- Exactly the incoming edges of the public schedule, once each. No
    unconsumed input or extra receipt can accompany a successful batch. -/
theorem Checked.coverage (c : Checked recipient deliveries opener) :
    let n := a.guardians.length
    let incoming := c.receipts.map (fun r => r.sender.toNat)
    incoming.Nodup ∧ (∀ i, i ∈ incoming ↔ (i, j.toNat) ∈ CeremonyPairs.pairs n) ∧
    c.receipts.length = n - 1 ∧ deliveries.length = c.receipts.length := by
  have positive := UInt64.le_iff_toNat_le.mp recipient.proof.guardian.1
  have upper := UInt64.le_iff_toNat_le.mp recipient.proof.guardian.2
  rw [recipient.index.2] at positive upper
  rw [recipient.count] at upper
  have lo : 1 ≤ j.toNat := positive
  have inside : j.toNat ∈ List.range' 1 a.guardians.length := by
    rw [List.mem_range'_1]
    omega
  have length := congrArg List.length c.order
  rw [List.length_map, senders, List.length_erase_of_mem inside, List.length_range'] at length
  have count := congrArg List.length c.identifiers
  simp only [List.length_map] at count
  dsimp only
  rw [c.order]
  have unique : (List.range' 1 a.guardians.length).Nodup := List.nodup_range'
  refine ⟨unique.erase _, ?_, length, count.symm⟩
  intro i
  rw [mem_senders, CeremonyPairs.mem_pairs]
  omega

end SafeVote.Format2.RecipientShares
