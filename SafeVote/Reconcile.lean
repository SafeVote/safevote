import SafeVote.Core

/-!
Private disposition of already authenticated returns. There are no selections,
decryption secrets, or public-box acceptance rules in this model. The authoritative
registry and records come from independent operators outside the checker.
-/
namespace SafeVote.Reconcile

abbrev Check := Except String
def radix := 2^32

inductive Channel where
  | remote | mail | inPerson | backup | provisional
  deriving DecidableEq, BEq, Repr

def channels := [Channel.remote, .mail, .inPerson, .backup, .provisional]

structure Elector where
  person : String
  district : String
  style : String
  active : Bool
  deriving DecidableEq, Repr

/-- For remote voting the token names an election-scoped signing key. Other
    channels use opaque authorization handles. Intervals include the left end. -/
structure Grant where
  token : String
  person : String
  channel : Channel
  since : Nat
  untilTime : Nat
  deriving DecidableEq, Repr

structure Plan where
  election : String
  policy : String
  opens : Nat
  closes : Nat
  precedence : List Channel
  reviewers : List String
  roll : List Elector
  grants : List Grant
  deriving DecidableEq

structure Return where
  election : String
  id : String
  person : String
  district : String
  style : String
  channel : Channel
  token : String
  epoch : Nat
  serial : Nat
  received : Nat
  deriving DecidableEq, Repr

structure Review where
  election : String
  ballot : String
  person : String
  reviewer : String
  approve : Bool
  reason : String
  deriving DecidableEq, Repr

def Entitled (p : Plan) (r : Return) : Prop :=
  ∃ v ∈ p.roll, v.person = r.person ∧ v.active = true ∧
    v.district = r.district ∧ v.style = r.style

instance (p : Plan) (r : Return) : Decidable (Entitled p r) := by
  unfold Entitled; infer_instance

def Authorized (p : Plan) (r : Return) : Prop :=
  r.election = p.election ∧ p.opens ≤ r.received ∧ r.received < p.closes ∧
  0 < r.serial ∧ r.serial < radix ∧ r.epoch < radix ∧
  ∃ g ∈ p.grants, g.token = r.token ∧ g.person = r.person ∧ g.channel = r.channel ∧
    g.since = r.epoch ∧ g.since ≤ r.received ∧ r.received < g.untilTime

instance (p : Plan) (r : Return) : Decidable (Authorized p r) := by
  unfold Authorized; infer_instance

/-- First listed channel has highest priority. Import order and receipt time
    never break a tie. Within a channel a newer grant outranks any older serial. -/
def priority (p : Plan) (c : Channel) := p.precedence.reverse.idxOf c

def score (p : Plan) (r : Return) :=
  (priority p r.channel * radix + r.epoch) * radix + r.serial

def forBallot (reviews : List Review) (r : Return) :=
  reviews.filter fun a => a.ballot == r.id && a.person == r.person && a.election == r.election

def approved (reviews : List Review) (r : Return) : Bool :=
  if r.channel = .provisional then
    match forBallot reviews r with
    | [a,b] => a.reviewer != b.reviewer && a.approve && b.approve
    | _ => false
  else true

/-- Every input row must be entitled and authorized. Ambiguous rankings fail
    before selection, even when an even higher-priority channel also exists. -/
structure Batch where
  plan : Plan
  rows : List Return
  reviews : List Review
  entitled : ∀ r ∈ rows, Entitled plan r
  authorized : ∀ r ∈ rows, Authorized plan r
  unique : (rows.map (fun r => (r.person, score plan r))).Nodup
  ids : (rows.map Return.id).Nodup

private def ensure (ok : Bool) (why : String) : Check Unit :=
  if ok then .ok () else .error why

def validatePlan (p : Plan) : Check Unit := do
  ensure (validId p.election && validId p.policy && p.opens < p.closes && p.closes < radix)
    "invalid-policy"
  ensure (p.precedence.length == channels.length && channels.all p.precedence.contains)
    "invalid-precedence"
  ensure (p.reviewers.length ≥ 2 && p.reviewers.all validId && decide p.reviewers.Nodup)
    "invalid-reviewers"
  ensure (!p.roll.isEmpty && p.roll.all fun v =>
    validId v.person && validId v.district && validId v.style) "invalid-elector"
  ensure (decide (p.roll.map Elector.person).Nodup) "duplicate-elector"
  ensure (decide (p.grants.map Grant.token).Nodup) "reused-credential"
  for g in p.grants do
    ensure (validId g.token && p.opens ≤ g.since && g.since < g.untilTime &&
      g.untilTime ≤ p.closes && p.roll.any (fun v => v.person == g.person)) "invalid-grant"
    ensure (p.grants.all fun h => g.token == h.token || g.person != h.person ||
      g.channel != h.channel || g.untilTime ≤ h.since || h.untilTime ≤ g.since)
      "overlapping-credential"

def validateReviews (p : Plan) (rows : List Return) (reviews : List Review) : Check Unit := do
  ensure (decide (reviews.map (fun a => (a.ballot, a.reviewer))).Nodup) "duplicate-review"
  for a in reviews do
    ensure (p.reviewers.contains a.reviewer && validId a.reason) "unauthorized-review"
    ensure (a.election == p.election && rows.any fun r =>
      r.channel == .provisional && r.id == a.ballot && r.person == a.person)
      "unmatched-review"
  for r in rows do
    if r.channel = .provisional then
      match forBallot reviews r with
      | [a,b] => ensure (a.approve == b.approve) "conflicting-review"
      | [] | [_] => throw "pending-review"
      | _ => throw "excess-reviews"

private def checkBound (p : Plan) (rows : List Return) (reviews : List Review) :
    Check { b : Batch // b.plan = p ∧ b.rows = rows ∧ b.reviews = reviews } := do
  validatePlan p
  ensure (rows.all (fun r => validId r.id)) "invalid-return-id"
  ensure (rows.all (fun r => r.election == p.election)) "wrong-election"
  ensure (rows.all (fun r => p.opens ≤ r.received && r.received < p.closes)) "outside-window"
  ensure (rows.all (fun r => 0 < r.serial && r.serial < radix)) "invalid-serial"
  ensure (rows.all (fun r => p.roll.any fun v => v.person == r.person && v.active))
    "ineligible-person"
  if hid : (rows.map Return.id).Nodup then
    if hv : ∀ r ∈ rows, Entitled p r then
      if hg : ∀ r ∈ rows, Authorized p r then
        if hu : (rows.map (fun r => (r.person, score p r))).Nodup then
          validateReviews p rows reviews
          return ⟨⟨p, rows, reviews, hv, hg, hu, hid⟩, rfl, rfl, rfl⟩
        else throw "conflicting-authorization"
      else throw "wrong-or-inactive-credential"
    else throw "wrong-district-or-style"
  else throw "duplicate-return"

def check (p : Plan) (rows : List Return) (reviews : List Review) : Check Batch :=
  (checkBound p rows reviews).map Subtype.val

theorem check_inputs {p : Plan} {rows : List Return} {reviews : List Review} {b : Batch}
    (h : check p rows reviews = .ok b) : b.plan = p ∧ b.rows = rows ∧ b.reviews = reviews := by
  unfold check at h
  cases e : checkBound p rows reviews with
  | error => simp [e, Except.map] at h
  | ok checked =>
    simp only [e, Except.map, Except.ok.injEq] at h
    exact h ▸ checked.property

/-- Rejected provisional returns remain in the decision log but cannot displace another return. -/
def contenders (b : Batch) := b.rows.filter (approved b.reviews)

def highest (p : Plan) (xs : List Return) (r : Return) :=
  xs.all (fun s => s.person != r.person || score p s ≤ score p r)

def effective (b : Batch) := (contenders b).filter (highest b.plan (contenders b))

inductive Disposition where
  | effective | superseded | otherChannel | provisionalRejected
  deriving DecidableEq, BEq, Repr

def classify (b : Batch) (candidates : List Return) (r : Return) : Disposition :=
  if approved b.reviews r then
    if highest b.plan candidates r then .effective
    else if candidates.any (fun s => s.person == r.person &&
      priority b.plan r.channel < priority b.plan s.channel) then .otherChannel
    else .superseded
  else .provisionalRejected

def disposition (b : Batch) := classify b (contenders b)

theorem effective_iff (b : Batch) (r : Return) :
    r ∈ effective b ↔ r ∈ contenders b ∧
      ∀ s ∈ contenders b, s.person = r.person → score b.plan s ≤ score b.plan r := by
  simp [effective, highest, List.all_eq_true]
  grind

/-- Arrival order can change report presentation, but cannot change
    membership in the effective set under the same plan and reviews. -/
theorem arrival_invariant (a b : Batch) (plan : a.plan = b.plan)
    (reviews : a.reviews = b.reviews) (rows : a.rows.Perm b.rows) (r : Return) :
    r ∈ effective a ↔ r ∈ effective b := by
  have same : ∀ s, s ∈ contenders a ↔ s ∈ contenders b := by
    intro s
    simp only [contenders, List.mem_filter, rows.mem_iff, reviews]
  rw [effective_iff, effective_iff, plan]
  simp only [same]

theorem disposition_correct (b : Batch) (r : Return) (hr : r ∈ b.rows) :
    disposition b r = .effective ↔ r ∈ effective b := by
  unfold disposition classify effective
  have hm : r ∈ contenders b ↔ approved b.reviews r = true := by simp [contenders, hr]
  rw [List.mem_filter, hm]
  split <;> try simp_all
  split <;> try simp_all

theorem effective_authorized (b : Batch) (r : Return) (hr : r ∈ effective b) :
    Entitled b.plan r ∧ Authorized b.plan r ∧ approved b.reviews r = true := by
  have h := List.mem_filter.mp ((effective_iff b r).mp hr).1
  exact ⟨b.entitled r h.1, b.authorized r h.1, h.2⟩

theorem one_per_person (b : Batch) : ((effective b).map Return.person).Nodup := by
  have sub : (effective b).Sublist b.rows := List.filter_sublist.trans List.filter_sublist
  have distinct := (sub.map (fun r => (r.person, score b.plan r))).nodup b.unique
  rw [List.Nodup, List.pairwise_map] at distinct ⊢
  apply distinct.imp_of_mem
  intro x y hx hy different same
  obtain ⟨mx, highX⟩ := (effective_iff b x).mp hx
  obtain ⟨my, highY⟩ := (effective_iff b y).mp hy
  exact different (Prod.ext same (Nat.le_antisymm (highY x mx same) (highX y my same.symm)))

theorem represented_people (b : Batch) (person : String) :
    person ∈ (effective b).map Return.person ↔ person ∈ (contenders b).map Return.person := by
  constructor
  · intro h
    exact (List.filter_sublist.map Return.person).subset h
  · intro h
    obtain ⟨r, hr, hp⟩ := List.mem_map.mp h
    let scores := ((contenders b).filter (fun s => s.person == person)).map (score b.plan)
    have inScores (s : Return) (hs : s ∈ contenders b) (same : s.person = person) :
        score b.plan s ∈ scores :=
      List.mem_map.mpr ⟨s, List.mem_filter.mpr ⟨hs, beq_iff_eq.mpr same⟩, rfl⟩
    have ne := List.ne_nil_of_mem (inScores r hr hp)
    obtain ⟨top, included, eq⟩ := List.mem_map.mp (List.max_mem (l := scores) ne)
    obtain ⟨hm, key⟩ := List.mem_filter.mp included
    have he := beq_iff_eq.mp key
    refine List.mem_map.mpr ⟨top, (effective_iff b top).mpr ⟨hm, ?_⟩, he⟩
    intro s hs same
    rw [eq]
    exact List.le_max_of_mem (inScores s hs (same.trans he))

theorem approved_provisional (reviews : List Review) (r : Return) (h : r.channel = .provisional) :
    approved reviews r = true ↔ ∃ a b, forBallot reviews r = [a,b] ∧
      a.reviewer ≠ b.reviewer ∧ a.approve = true ∧ b.approve = true := by
  unfold approved
  simp only [h, ↓reduceIte]
  split <;> simp_all <;> grind

/-- Lexicographic ranking for bounded authorized fields. A stale high serial
    cannot overtake a new grant, or a higher-precedence channel. -/
theorem rank_strict (p : Plan) (x y : Return)
    (xe : x.epoch < radix) (ye : y.epoch < radix) (xs : x.serial < radix) (ys : y.serial < radix)
    (h : priority p x.channel < priority p y.channel ∨
      (x.channel = y.channel ∧ (x.epoch < y.epoch ∨
        (x.epoch = y.epoch ∧ x.serial < y.serial)))) :
    score p x < score p y := by
  unfold score
  simp only [radix, show (2:Nat)^32 = 4294967296 by decide] at *
  rcases h with h | ⟨hc, h⟩
  · omega
  · rw [hc]; omega

theorem superseded_cannot_win (b : Batch) (x y : Return)
    (hy : y ∈ contenders b) (same : y.person = x.person)
    (h : priority b.plan x.channel < priority b.plan y.channel ∨
      (x.channel = y.channel ∧ (x.epoch < y.epoch ∨
        (x.epoch = y.epoch ∧ x.serial < y.serial)))) : x ∉ effective b := by
  intro hx
  have xr := (effective_authorized b x hx).2.1
  have yr := b.authorized y (List.mem_filter.mp hy).1
  obtain ⟨_, _, _, _, sx, ex, _⟩ := xr
  obtain ⟨_, _, _, _, sy, ey, _⟩ := yr
  exact (Nat.not_lt_of_ge (((effective_iff b x).mp hx).2 y hy same))
    (rank_strict b.plan x y ex ey sx sy h)

end SafeVote.Reconcile
