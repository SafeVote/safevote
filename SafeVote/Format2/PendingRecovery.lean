import SafeVote.Format2.Pending

/-! # Evidence after an interrupted submission

Interpret the existing test-mode checks without changing their wire format.
The caller identifies the service read, keeps the first history fixed during
comparison and supplies the expected revision. A comparison never supplies
a receipt. No finding authorizes a new ballot, identifies the latest copy
or performs a storage operation. -/
namespace SafeVote.Format2.PendingRecovery
open Profile Pending

variable {pin code : Digest} {s : Saved} {x y : AdmissionWire.Input}

/-- `excluded` concerns the saved entry on this branch only. -/
inductive Finding where
  | confirmed | unresolved | review | excluded | fork (position : Nat)
  deriving DecidableEq, Repr

/-- The head announced with the history and the revision expected locally. -/
structure Expected where
  size : Nat
  root : Bytes
  revision : Nat
  deriving DecidableEq

def observed (r : Pending.Checked pin code x s) : Expected :=
  let checkpoint := r.audit.timeline.checkpoint.checkpoint
  ⟨checkpoint.size, checkpoint.root, r.header.revision.toNat⟩

/-- A separate service history read can cover later entries. The immediate
    cast response has its own additional single-append check. -/
def service (expected : Expected) (r : Pending.Checked pin code x s) : Finding :=
  if observed r ≠ expected then .review
  else if classify x s = .exact then .confirmed
  else if resolve r = .unresolved then .unresolved else .review

structure ServiceSound (expected : Expected) (r : Pending.Checked pin code x s) : Prop where
  confirmed : service expected r = .confirmed ↔ observed r = expected ∧ Matches x s
  receipt : service expected r = .confirmed →
    resolve r = .seen ∧ ∃ kept, r.audit.receipts[bodyIndex x s.position]? =
      some ⟨s.position, s.tracker, r.header, kept⟩
  unresolved : service expected r = .unresolved →
    observed r = expected ∧ resolve r = .unresolved ∧ s.ballot.entry ∉ x.rules.entries

theorem service_sound (expected : Expected) (r : Pending.Checked pin code x s) :
    ServiceSound expected r := by
  have exactHit : service expected r = .confirmed ↔
      observed r = expected ∧ classify x s = .exact := by
    by_cases same : observed r = expected
    · cases h : classify x s <;> cases t : resolve r <;> simp [service, same, h, t]
    · simp [service, same]
  refine ⟨exactHit.trans (and_congr_right fun _ => r.classification.2.1), ?_, ?_⟩
  · intro hit
    have h := (exactHit.mp hit).2
    exact ⟨r.exact_seen h, r.exact_receipt h⟩
  · intro hit
    unfold service at hit
    split at hit
    · contradiction
    next same =>
      split at hit
      · contradiction
      split at hit
      next unresolved => exact ⟨Decidable.of_not_not same, unresolved, r.absent (by simp [unresolved])⟩
      · contradiction

def longer (a b : List Bytes) : List Bytes := if a.length < b.length then b else a

private theorem prefixes {a b : List Bytes} (ok : (relation a b).firstDifference = none) :
    a <+: longer a b ∧ b <+: longer a b := by
  have h := relation_classified a b
  generalize relation a b = compared at h ok
  cases h with
  | same equal => subst b; simp [longer]
  | firstShorter strict shared =>
    rw [longer, ite_eq_left strict]
    exact ⟨List.prefix_iff_eq_take.mpr shared.symm, List.prefix_refl b⟩
  | secondShorter strict shared =>
    rw [longer, ite_eq_right (Nat.not_lt.mpr (Nat.le_of_lt strict))]
    exact ⟨List.prefix_refl a, List.prefix_iff_eq_take.mpr shared.symm⟩
  | fork => contradiction

/-- The consumed revision may have been witnessed in either history.
    A continuation must extend the actual longer list of log entries, not
    merely equal its size or report a matching hash. -/
theorem compatible_displacement_excludes
    (a : Pending.Checked pin code x s) (b : Pending.Checked pin code y s)
    (ok : (relation x.rules.entries y.rules.entries).firstDifference = none)
    (hit : resolve a = .displaced ∨ resolve b = .displaced)
    {z : AdmissionWire.Input} {closed : Bool} (later : AdmissionReport.Checked .test pin code z closed)
    (extendsLog : longer x.rules.entries y.rules.entries <+: z.rules.entries) :
    s.ballot.entry ∉ z.rules.entries := by
  obtain ⟨left, right⟩ := prefixes ok
  rcases hit with h | h
  · obtain ⟨_, ext⟩ := left.trans extendsLog
    exact a.displaced_excludes h later ext.symm
  · obtain ⟨_, ext⟩ := right.trans extendsLog
    exact b.displaced_excludes h later ext.symm

/-- A differing entry rules out a single append-only continuation, even
    if both checkpoints carry a receipt for the same saved ballot. -/
theorem fork_no_common_extension {a b : List Bytes} {i : Nat}
    (hit : (relation a b).firstDifference = some i) (rows : List Bytes) :
    ¬ (a <+: rows ∧ b <+: rows) := by
  have h := relation_classified a b
  generalize relation a b = compared at h hit
  cases h with
  | same | firstShorter | secondShorter => contradiction
  | fork j left right _ different =>
    rintro ⟨⟨u, rfl⟩, ⟨v, eq⟩⟩
    apply different
    rw [← List.getElem?_append_left (l₂ := u) left, ← eq, List.getElem?_append_left right]

def pair (a : Pending.Checked pin code x s) (b : Pending.Checked pin code y s) : Finding :=
  match (relation x.rules.entries y.rules.entries).firstDifference with
  | some i => .fork i
  | none => if resolve a = .displaced ∨ resolve b = .displaced then .excluded else .review

structure PairSound (a : Pending.Checked pin code x s) (b : Pending.Checked pin code y s) : Prop where
  preserve : pair a b ≠ .confirmed ∧ pair a b ≠ .unresolved
  conflict : ∀ i, pair a b = .fork i ↔
    (relation x.rules.entries y.rules.entries).firstDifference = some i
  excluded : pair a b = .excluded →
    s.ballot.entry ∉ x.rules.entries ∧ s.ballot.entry ∉ y.rules.entries ∧
    ∀ {z : AdmissionWire.Input} {closed : Bool}, AdmissionReport.Checked .test pin code z closed →
      longer x.rules.entries y.rules.entries <+: z.rules.entries → s.ballot.entry ∉ z.rules.entries

theorem pair_sound (a : Pending.Checked pin code x s) (b : Pending.Checked pin code y s) :
    PairSound a b := by
  cases h : (relation x.rules.entries y.rules.entries).firstDifference with
  | some i => constructor <;> simp [pair, h]
  | none =>
    by_cases hit : resolve a = .displaced ∨ resolve b = .displaced
    · obtain ⟨left, right⟩ := compatible_displacement a b h hit
      exact ⟨by simp [pair, h, hit], by simp [pair, h, hit],
        fun _ => ⟨left, right, fun later ext => compatible_displacement_excludes a b h hit later ext⟩⟩
    · constructor <;> simp [pair, h, hit]

/-- Both interpretations refer to the exact decoded inputs and the same
    evidence that produced the public checker's JSON response. -/
theorem check_sound {mode : UInt32} {definition election input : Bytes} {output : String}
    (ok : Pending.check mode definition election input = .ok output) :
    mode = 0 ∧ ∃ pin code s x, DefinitionReport.digest definition = .ok pin ∧
      DefinitionReport.digest election = .ok code ∧ read input = .ok (s,x) ∧
      ∃ r, verify pin code x s = .ok r ∧ output = report r ∧ ∀ expected, ServiceSound expected r := by
  obtain ⟨test,p,c,t,u,hp,hc,parsed,r,verified,returned⟩ := check_ok ok
  exact ⟨test,p,c,t,u,hp,hc,parsed,r,verified,returned,fun expected => service_sound expected r⟩

theorem checkPair_sound {mode : UInt32} {definition election input : Bytes} {output : String}
    (ok : Pending.checkPair mode definition election input = .ok output) :
    mode = 0 ∧ ∃ pin code s x y, DefinitionReport.digest definition = .ok pin ∧
      DefinitionReport.digest election = .ok code ∧ readPair input = .ok (s,x,y) ∧
      ∃ a b, verify pin code x s = .ok a ∧ verify pin code y s = .ok b ∧
        a.header = b.header ∧ output = reportPair a b ∧ PairSound a b := by
  obtain ⟨test,p,c,t,u,v,hp,hc,parsed,a,b,first,second,header,returned⟩ := checkPair_ok ok
  exact ⟨test,p,c,t,u,v,hp,hc,parsed,a,b,first,second,header,returned,pair_sound a b⟩

end SafeVote.Format2.PendingRecovery
