import SafeVote.Profile.Crypto

namespace SafeVote.Profile

def maxRecords := 256

structure Config where
  epoch : Bytes
  manifest : Bytes
  roll : Bytes
  key : Nat
  issuer : Bytes
  intake : Bytes
  witnesses : List Bytes

def Config.pin (c : Config) := domain "config" (join
  ([c.epoch, c.manifest, c.roll, point c.key, c.issuer, c.intake] ++ c.witnesses))

def checkConfig (expected : Bytes) (c : Config) : Check Unit := do
  require (c.pin == expected) "election-pin-mismatch"
  let keys := c.issuer :: c.intake :: c.witnesses
  require ([c.epoch, c.manifest, c.roll].all (·.size == 32) && c.witnesses.length == 4 &&
    keys.all rsaKey && decide keys.Nodup && c.key != 1 && member c.key) "invalid-election-keys"

def leaf (value : Bytes) := sha ((ByteArray.empty.push 0) ++ value)
def node (l r : Bytes) := sha ((ByteArray.empty.push 1) ++ l ++ r)

private def level : List Bytes → List Bytes
  | a :: b :: rest => node a b :: level rest
  | xs => xs

private theorem level_le (xs : List Bytes) : (level xs).length ≤ xs.length := by
  fun_induction level xs <;> simp_all <;> omega

private def reduce : (xs : List Bytes) → Bytes
  | [] => sha ByteArray.empty
  | [x] => x
  | a :: b :: xs => reduce (node a b :: level xs)
termination_by xs => xs.length
decreasing_by have := level_le xs; simp; omega

def root (commitments : List Bytes) := reduce (commitments.map leaf)

/-- Only actual siblings consume proof elements. An odd rightmost subtree is promoted. -/
def pathRoot (size index : Nat) (value : Bytes) (path : List Bytes) : Option Bytes := do
  if index >= size then none
  else if size == 1 then if path.isEmpty then some value else none
  else
    let (parent, rest) ←
      if index % 2 == 1 then path.head?.map fun left => (node left value, path.drop 1)
      else if index + 1 < size then path.head?.map fun right => (node value right, path.drop 1)
      else some (value, path)
    pathRoot ((size + 1) / 2) (index / 2) parent rest
termination_by size
decreasing_by simp_all; omega

structure Signature where
  signer : Nat
  bytes : Bytes

def quorum (keys : List Bytes) (message : Bytes) (sigs : List Signature) : Bool :=
  3 ≤ sigs.length && sigs.length ≤ 4 && decide (sigs.map Signature.signer).Nodup &&
  sigs.all fun s => (keys[s.signer]?).any (signatureOK · message s.bytes)

inductive Phase | openLog | close deriving BEq, DecidableEq
structure Checkpoint where
  phase : Phase
  size : Nat
  root : Bytes
  signatures : List Signature

def Checkpoint.digest (cp : Checkpoint) (pin : Bytes) := domain
  (if cp.phase == .close then "close" else "snapshot") (pin ++ word cp.size ++ cp.root)

def checkCheckpoint (c : Config) (cp : Checkpoint) : Check Unit := do
  require (cp.size ≤ maxRecords && cp.root.size == 32 &&
    (cp.size != 0 || cp.root == root [])) "invalid-checkpoint"
  require (quorum c.witnesses (cp.digest c.pin) cp.signatures) "checkpoint-quorum"

structure Receipt where
  index : Nat
  commitment : Bytes
  signature : Bytes

structure Inclusion where
  entry : Bytes
  siblings : List Bytes

inductive Admission | inSnapshot | inClose | awaiting | outsideClose | slotConflict
  deriving DecidableEq

def validPath (r : Receipt) (cp : Checkpoint) (e : Inclusion) :=
  e.entry.size == 32 && e.siblings.length ≤ 8 && e.siblings.all (·.size == 32) &&
  pathRoot cp.size r.index (leaf e.entry) e.siblings == some cp.root

def classifyReceipt (r : Receipt) (cp : Checkpoint) (evidence : Option Inclusion) : Check Admission := do
  if r.index >= cp.size then
    require evidence.isNone "unexpected-inclusion-path"
    return if cp.phase = .close then .outsideClose else .awaiting
  let some e := evidence | throw "inclusion-proof-needed"
  require (validPath r cp e) "invalid-inclusion-proof"
  if e.entry != r.commitment then return .slotConflict
  return if cp.phase = .close then .inClose else .inSnapshot

theorem in_close_iff (r : Receipt) (cp : Checkpoint) (e : Inclusion) :
    classifyReceipt r cp (some e) = .ok .inClose ↔
    r.index < cp.size ∧ validPath r cp e = true ∧ e.entry = r.commitment ∧ cp.phase = .close := by
  unfold classifyReceipt
  by_cases hi : r.index ≥ cp.size
  · simp [hi, require, Bind.bind, Except.bind, Nat.not_lt.mpr hi]
  · have lt := Nat.lt_of_not_ge hi
    cases hp : validPath r cp e <;> cases phase : cp.phase <;>
      by_cases he : e.entry = r.commitment <;>
      simp [hi, lt, hp, he, require, Bind.bind, Except.bind, pure, Except.pure]

def checkReceipt (c : Config) (r : Receipt) (cp : Checkpoint) (e : Option Inclusion) : Check Admission := do
  checkCheckpoint c cp
  require (r.index < maxRecords && r.commitment.size == 32 && signatureOK c.intake
    (domain "receipt" (c.pin ++ word r.index ++ r.commitment)) r.signature) "invalid-intake-receipt"
  classifyReceipt r cp e

def prefixMatches (old new : Checkpoint) (entries : List Bytes) : Prop :=
  old.size ≤ new.size ∧ entries.length = new.size ∧
  (old.phase = .close → new.phase = .close ∧ old.size = new.size) ∧
  root (entries.take old.size) = old.root ∧ root entries = new.root
instance (a b : Checkpoint) (xs : List Bytes) : Decidable (prefixMatches a b xs) := by
  unfold prefixMatches
  infer_instance

def checkPrefix (c : Config) (old new : Checkpoint) (entries : List Bytes) : Check Unit :=
  match checkCheckpoint c old, checkCheckpoint c new with
  | .error e, _ | _, .error e => .error e
  | .ok (), .ok () =>
    if prefixMatches old new entries then require (entries.all (·.size == 32)) "invalid-entry"
    else .error "inconsistent-history"

theorem checked_prefix {c old new xs} (h : checkPrefix c old new xs = .ok ()) :
    prefixMatches old new xs := by
  unfold checkPrefix at h
  split at h <;> try contradiction
  split at h <;> simp_all

end SafeVote.Profile
