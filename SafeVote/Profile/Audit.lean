import SafeVote.Profile.Board

namespace SafeVote.Profile

/-- These fields are private to the reconciliation ceremony. -/
structure Opening where
  handle : Bytes
  serial : Nat
  salt : Bytes
  ballot : Ballot
  authorization : Bytes
  intakeSignature : Bytes
  deriving DecidableEq

def Opening.commitment (s : Opening) (pin : Bytes) := domain "submission"
  (pin ++ s.salt ++ s.handle ++ word s.serial ++ s.ballot.bytes)

def rollDigest (handles : List Bytes) := domain "roll" (word handles.length ++ join handles)

def winners (xs : List Opening) : List Opening :=
  xs.filter fun s => xs.all fun t => t.handle != s.handle || t.serial ≤ s.serial

theorem winner_iff (s : Opening) (xs : List Opening) :
    s ∈ winners xs ↔ s ∈ xs ∧ ∀ t ∈ xs, t.handle = s.handle → t.serial ≤ s.serial := by
  simp [winners, List.mem_filter, List.all_eq_true]
  grind

theorem winners_one_per_handle (xs : List Opening)
    (unique : (xs.map (fun s => (s.handle, s.serial))).Nodup) :
    ((winners xs).map Opening.handle).Nodup := by
  have distinct := ((List.filter_sublist (l := xs) (p := fun s =>
    xs.all fun t => t.handle != s.handle || t.serial ≤ s.serial)).map
    (fun s => (s.handle, s.serial))).nodup unique
  change ((winners xs).map (fun s => (s.handle, s.serial))).Nodup at distinct
  rw [List.Nodup, List.pairwise_map] at distinct ⊢
  apply distinct.imp_of_mem
  intro a b ha hb different same
  obtain ⟨ma, highA⟩ := (winner_iff a xs).mp ha
  obtain ⟨mb, highB⟩ := (winner_iff b xs).mp hb
  exact different (Prod.ext same (Nat.le_antisymm (highB a ma same) (highA b mb same.symm)))

theorem represented_handles (xs : List Opening) (handle : Bytes) :
    handle ∈ (winners xs).map Opening.handle ↔ handle ∈ xs.map Opening.handle := by
  constructor
  · intro h
    obtain ⟨s,hs,key⟩ := List.mem_map.mp h
    exact List.mem_map.mpr ⟨s, ((winner_iff s xs).mp hs).1, key⟩
  · intro h
    let ranks := (xs.filter (fun t => t.handle == handle)).map Opening.serial
    have inRanks (t : Opening) (ht : t ∈ xs) (key : t.handle = handle) : t.serial ∈ ranks :=
      List.mem_map.mpr ⟨t, List.mem_filter.mpr ⟨ht, beq_iff_eq.mpr key⟩, rfl⟩
    obtain ⟨s, hs, skey⟩ := List.mem_map.mp h
    have ne := List.ne_nil_of_mem (inRanks s hs skey)
    obtain ⟨top, inGroup, rank⟩ := List.mem_map.mp (List.max_mem (l := ranks) ne)
    obtain ⟨ht, key⟩ := List.mem_filter.mp inGroup
    have key' := beq_iff_eq.mp key
    refine List.mem_map.mpr ⟨top, (winner_iff top xs).mpr ⟨ht, ?_⟩, key'⟩
    intro t ht same
    rw [rank]
    exact List.le_max_of_mem (inRanks t ht (same.trans key'))

def aggregate (key : Nat) (xs : List Opening) (blinder : Nat) : Cipher :=
  (winners xs).foldl (fun product s => product.times s.ballot.ct) (encryption key blinder false)

structure ResultData where
  count : Nat
  ct : Cipher
  yes : Nat
  decryption : Response

def ResultData.statement (r : ResultData) (close : Bytes) :=
  domain "aggregate" (close ++ word r.count ++ r.ct.bytes)

def ResultData.message (r : ResultData) (close : Bytes) :=
  domain "result" (r.statement close ++ word r.yes ++ r.decryption.bytes)

def checkResultData (c : Config) (cp : Checkpoint) (r : ResultData) : Check Unit := do
  checkCheckpoint c cp
  require (cp.phase == .close) "close-required"
  require (r.yes ≤ r.count && r.count ≤ cp.size) "invalid-turnout"
  require (decryptOK (r.statement (cp.digest c.pin)) c.key r.ct r.yes r.decryption)
    "invalid-tally-decryption"

def checkCertifiedResult (c : Config) (cp : Checkpoint) (r : ResultData)
    (sigs : List Signature) : Check Unit := do
  checkResultData c cp r
  require (quorum c.witnesses (r.message (cp.digest c.pin)) sigs) "result-quorum"

def checkAggregate (key : Nat) (xs : List Opening) (blinder : Nat) (r : ResultData) : Check Unit :=
  if 0 < blinder ∧ blinder < q ∧ r.count = (winners xs).length ∧ r.ct = aggregate key xs blinder then
    .ok () else .error "effective-aggregate-mismatch"

theorem checked_aggregate_iff (key xs blinder r) :
    checkAggregate key xs blinder r = .ok () ↔
      0 < blinder ∧ blinder < q ∧ r.count = (winners xs).length ∧ r.ct = aggregate key xs blinder := by
  unfold checkAggregate
  split <;> simp_all

def checkOpenings (c : Config) (cp : Checkpoint) (roll : List Bytes) (xs : List Opening) : Check Unit := do
  let pin := c.pin
  require (roll.length ≤ maxRecords && roll.all (·.size == 32) && decide roll.Nodup &&
    rollDigest roll == c.roll) "roll-mismatch"
  require (xs.length == cp.size && root (xs.map (·.commitment pin)) == cp.root) "admissions-mismatch"
  require (decide (xs.map (fun s => (s.handle, s.serial))).Nodup) "duplicate-authorization"
  require (decide (xs.map (·.ballot.ct)).Nodup) "replayed-ciphertext"
  require (decide (xs.map Opening.salt).Nodup) "reused-salt"
  for (s, i) in xs.zipIdx do
    require (roll.contains s.handle && s.salt.size == 32 && 0 < s.serial && s.serial < 2^32)
      "ineligible-authorization"
    let entry := s.commitment pin
    require (signatureOK c.issuer (domain "authorize" (pin ++ entry)) s.authorization)
      "invalid-authorization"
    require (signatureOK c.intake (domain "receipt" (pin ++ word i ++ entry)) s.intakeSignature)
      "invalid-intake-receipt"
    require (bitOK pin c.key s.ballot) "invalid-binary-proof"

def checkPrivateAudit (c : Config) (cp : Checkpoint) (r : ResultData) (roll : List Bytes)
    (xs : List Opening) (blinder : Nat) : Check Unit :=
  match checkResultData c cp r, checkOpenings c cp roll xs with
  | .error e, _ | _, .error e => .error e
  | .ok (), .ok () => checkAggregate c.key xs blinder r

theorem checked_private_aggregate {c cp r roll xs blinder}
    (ok : checkPrivateAudit c cp r roll xs blinder = .ok ()) :
    r.count = (winners xs).length ∧ r.ct = aggregate c.key xs blinder := by
  unfold checkPrivateAudit at ok
  split at ok <;> try contradiction
  exact ((checked_aggregate_iff ..).mp ok).2.2

end SafeVote.Profile
