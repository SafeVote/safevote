import Std

namespace SafeVote

/-- All identifiers are opaque machine identifiers. Display labels belong to the host. -/
def validId (s : String) : Bool :=
  0 < s.utf8ByteSize && s.utf8ByteSize ≤ 64 &&
    s.toList.all (fun c => c.isAlphanum && c.toNat < 128 || "-_.".toList.contains c)

structure Contest where
  id : String
  options : List String
  limit : Nat
  deriving Repr, DecidableEq

def Contest.Valid (c : Contest) : Prop :=
  validId c.id ∧ 0 < c.limit ∧ c.limit ≤ c.options.length ∧ c.options.length ≤ 64 ∧
  c.options.Nodup ∧ c.options.all validId = true
instance (c : Contest) : Decidable c.Valid := by unfold Contest.Valid; infer_instance

structure Manifest where
  id : String
  contests : List Contest
  deriving Repr

def Manifest.Valid (m : Manifest) : Prop :=
  validId m.id ∧ 0 < m.contests.length ∧ m.contests.length ≤ 32 ∧
    (m.contests.map Contest.id).Nodup ∧ ∀ c ∈ m.contests, c.Valid
instance (m : Manifest) : Decidable m.Valid := by unfold Manifest.Valid; infer_instance

structure Answer where
  contest : String
  choices : List String
  deriving Repr

def Contest.Allows (c : Contest) (a : Answer) : Prop :=
  a.contest = c.id ∧ a.choices.length ≤ c.limit ∧ a.choices.Nodup ∧
    ∀ s ∈ a.choices, s ∈ c.options
instance (c : Contest) (a : Answer) : Decidable (c.Allows a) := by
  unfold Contest.Allows; infer_instance

/-- Consume both lists together. Every contest needs an explicit answer, even if blank. -/
def answersFit : List Contest → List Answer → Bool
  | [], [] => true
  | c :: cs, a :: as => decide (c.Allows a) && answersFit cs as
  | _, _ => false

inductive Disposition where
  | cast | challenged
  deriving Repr, DecidableEq, BEq

structure Record where
  election : String
  id : String
  disposition : Disposition
  answers : List Answer
  deriving Repr

def Record.ValidFor (r : Record) (m : Manifest) : Prop :=
  r.election = m.id ∧ validId r.id ∧ answersFit m.contests r.answers = true
instance (r : Record) (m : Manifest) : Decidable (r.ValidFor m) := by
  unfold Record.ValidFor; infer_instance

/-- No public constructor can create this value without the three invariants. -/
structure Batch (m : Manifest) where
  records : List Record
  manifestValid : m.Valid
  distinctRecords : (records.map Record.id).Nodup
  recordsValid : ∀ r ∈ records, r.ValidFor m

def checkBatch (m : Manifest) (rs : List Record) : Except String (Batch m) :=
  if hm : m.Valid then
    if rs.length > 1024 then .error "batch-limit"
    else if hd : (rs.map Record.id).Nodup then
      if hr : ∀ r ∈ rs, r.ValidFor m then .ok ⟨rs, hm, hd, hr⟩
      else .error "invalid-ballot"
    else .error "duplicate-record"
  else .error "invalid-manifest"

def isCast (r : Record) : Bool := decide (r.disposition = .cast)

def selected (contest option : String) (r : Record) : Bool :=
  r.answers.any (fun a => a.contest == contest && a.choices.contains option)

def votes (rs : List Record) (contest option : String) : Nat :=
  rs.countP (fun r => isCast r && selected contest option r)

structure ContestTotals where
  contest : String
  counts : List (String × Nat)
  deriving Repr

structure Result where
  election : String
  cast : Nat
  challenged : Nat
  contests : List ContestTotals
  deriving Repr

def tally {m : Manifest} (batch : Batch m) : Result :=
  let rs := batch.records
  let cast := rs.countP isCast
  ⟨m.id, cast, rs.length - cast, m.contests.map fun c =>
    ⟨c.id, c.options.map fun s => (s, votes rs c.id s)⟩⟩

end SafeVote
