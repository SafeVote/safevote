import SafeVote.Format2.Definition

/-! # Roll accounts for indexed admission replay

The host audit authenticates the roll and the policy. Construction below
checks the credential and style of every supplied leaf, even a nonvoter.
Keys are exact handle bytes. No hashing or numeric truncation is involved. -/

namespace SafeVote.Format2.Audit
open Profile

/-- Immutable facts at lock, including the source pair in the public roll. -/
structure Registration (c : LockedLog.Config) (styles : List Definition.Style) where
  pair : Bytes × Bytes
  leaf : Roll.Leaf
  read : Roll.readLeaf pair.1 = .ok leaf
  key : Credential
  initial : Credential.read c.policy.allowed c.policy.authorities leaf.credentialId pair.2 = .ok key
  style : Definition.Style
  listed : style ∈ styles
  styled : style.ballot.id = leaf.styleId
  assigned : style.units.contains leaf.unitId.val = true

def register (c : LockedLog.Config) (styles : List Definition.Style) (pair : Bytes × Bytes) :
    Check { r : Registration c styles // r.pair = pair } := do
  match read : Roll.readLeaf pair.1 with
  | .error e => throw e
  | .ok leaf =>
    match initial : Credential.read c.policy.allowed c.policy.authorities leaf.credentialId pair.2 with
    | .error e => throw e
    | .ok key =>
      match listed : styles.find? (fun s => s.ballot.id == leaf.styleId) with
      | none => throw "ballot.style"
      | some style =>
        if assigned : style.units.contains leaf.unitId.val = true then
          return ⟨⟨pair, leaf, read, key, initial, style, List.mem_of_find?_eq_some listed,
            eq_of_beq (List.find?_some
              (p := fun s : Definition.Style => s.ballot.id == leaf.styleId) listed),
            assigned⟩, rfl⟩
        else throw "ballot.style"

structure Account (c : LockedLog.Config) (styles : List Definition.Style) where
  registration : Registration c styles
  current : Roll.Current
  admission : Admission.State

abbrev Accounts (c : LockedLog.Config) (styles : List Definition.Style) :=
  Std.TreeMap Bytes (Account c styles)

variable {c : LockedLog.Config} {styles : List Definition.Style} {pairs : List (Bytes × Bytes)}

def Registration.start (r : Registration c styles) : Account c styles :=
  ⟨r, Roll.initial r.leaf, Admission.initial⟩

/-- The ordered registrations reproduce every source pair. The table
    contains exactly those accounts, each in its initial state. -/
structure AccountIndex (c : LockedLog.Config) (styles : List Definition.Style)
    (pairs : List (Bytes × Bytes)) where
  roster : List (Registration c styles)
  ordered : roster.map Registration.pair = pairs
  nodup : (roster.map fun r => r.leaf.handle.val).Nodup
  table : Accounts c styles
  lookup : ∀ tag a, table[tag]? = some a ↔
    ∃ r ∈ roster, r.leaf.handle.val = tag ∧ r.start = a

namespace AccountIndex

private def prepend (r : Registration c styles) (idx : AccountIndex c styles pairs)
    (fresh : idx.table[r.leaf.handle.val]? = none) : AccountIndex c styles (r.pair :: pairs) where
  roster := r :: idx.roster
  ordered := by rw [List.map_cons, idx.ordered]
  nodup := by
    apply List.nodup_cons.mpr
    refine ⟨?_, idx.nodup⟩
    intro inside
    obtain ⟨q, member, same⟩ := List.mem_map.mp inside
    have present := (idx.lookup _ _).mpr ⟨q, member, same, rfl⟩
    rw [fresh] at present
    contradiction
  table := idx.table.insert r.leaf.handle.val r.start
  lookup := by
    intro tag a
    by_cases same : r.leaf.handle.val = tag
    · subst tag
      rw [Std.TreeMap.getElem?_insert_self]
      constructor
      · exact fun h => ⟨r, .head _, rfl, Option.some.inj h⟩
      · rintro ⟨s, mem, key, rfl⟩
        rcases List.mem_cons.mp mem with rfl | old
        · rfl
        · have found := (idx.lookup _ _).mpr ⟨s, old, key, rfl⟩
          rw [fresh] at found
          contradiction
    · simp [Std.TreeMap.getElem?_insert, same, idx.lookup]

/-- Number of voters in the county-scale account rehearsal. -/
def countyLimit := 48898

/-- Insert the already validated registrations from the end of the roll.
Prepending makes the final certified roster match the supplied order. -/
private def indexRegistered (rs : List (Registration c styles)) {done : List (Bytes × Bytes)}
    (idx : AccountIndex c styles done) :
    Check (AccountIndex c styles (rs.reverse.map Registration.pair ++ done)) :=
  match rs with
  | [] => .ok idx
  | r :: rest =>
    if fresh : idx.table[r.leaf.handle.val]? = none then
      have order : (r :: rest).reverse.map Registration.pair ++ done =
          rest.reverse.map Registration.pair ++ (r.pair :: done) := by simp
      order ▸ indexRegistered rest (prepend r idx fresh)
    else .error "roll.order"

/-- Validate every pair in input order before checking for duplicate handles,
matching the small reader's refusal order without one stack frame per voter. -/
private def registerPairs (c : LockedLog.Config) (styles : List Definition.Style)
    (todo : List (Bytes × Bytes)) (rs : List (Registration c styles)) :
    Check (AccountIndex c styles (rs.reverse.map Registration.pair ++ todo)) :=
  match todo with
  | [] => indexRegistered rs ⟨[],rfl,List.nodup_nil,∅,by simp⟩
  | pair :: rest => do
    let ⟨r,paired⟩ ← register c styles pair
    have order : rs.reverse.map Registration.pair ++ pair :: rest =
        (r :: rs).reverse.map Registration.pair ++ rest := by simp [paired]
    order ▸ registerPairs c styles rest (r :: rs)

private def buildWithin (limit : Nat) (c : LockedLog.Config) (styles : List Definition.Style)
    (pairs : List (Bytes × Bytes)) : Check (AccountIndex c styles pairs) :=
  if (pairs.drop limit).isEmpty then registerPairs c styles pairs []
  else .error "limits.exceeded"

/-- The bounded reference audit currently admits at most 64 leaves. -/
def build (c : LockedLog.Config) (styles : List Definition.Style) (pairs : List (Bytes × Bytes)) :
    Check (AccountIndex c styles pairs) := buildWithin 64 c styles pairs

/-- County account construction uses the same registration checks and returns
the same ordered-roster and exact table-lookup certificate as the bounded reader. -/
def buildCounty (c : LockedLog.Config) (styles : List Definition.Style) (pairs : List (Bytes × Bytes)) :
    Check (AccountIndex c styles pairs) := buildWithin countyLimit c styles pairs

theorem buildCounty_eq_build (config : LockedLog.Config) (ss : List Definition.Style)
    (xs : List (Bytes × Bytes)) (within : xs.length ≤ 64) :
    buildCounty config ss xs = build config ss xs := by
  have county : xs.length ≤ countyLimit := Nat.le_trans within (by decide)
  simp [build, buildCounty, buildWithin, List.drop_eq_nil_of_le within, List.drop_eq_nil_of_le county]
  rfl

end AccountIndex

/-- An update cannot insert an unknown handle, mutate the registration
    at lock, or affect the lookup of any other key (present or absent). -/
structure Updated (before : Accounts c styles) (handle : Digest)
    (step : Account c styles → Account c styles → Prop) where
  table : Accounts c styles
  old : Account c styles
  next : Account c styles
  found : before[handle.val]? = some old
  named : old.registration.leaf.handle = handle
  immutable : next.registration = old.registration
  checked : step old next
  changed : table[handle.val]? = some next
  unchanged : ∀ tag, tag ≠ handle.val → table[tag]? = before[tag]?

/-- Every lookup still names the same registration (or none), even for
    the updated handle. Only the evolving credential and admission state move. -/
theorem Updated.registration_eq {before : Accounts c styles} {handle : Digest}
    {step : Account c styles → Account c styles → Prop}
    (u : Updated before handle step) (tag : Bytes) :
    (u.table[tag]?).map Account.registration = (before[tag]?).map Account.registration := by
  by_cases same : tag = handle.val
  · rw [same, u.changed, u.found, Option.map_some, Option.map_some, u.immutable]
  · rw [u.unchanged tag same]

def update (before : Accounts c styles) (handle : Digest)
    {step : Account c styles → Account c styles → Prop}
    (old : Account c styles) (found : before[handle.val]? = some old)
    (named : old.registration.leaf.handle = handle)
    (current : Roll.Current) (admission : Admission.State)
    (checked : step old ⟨old.registration, current, admission⟩) :
    Updated before handle step :=
  let next : Account c styles := ⟨old.registration, current, admission⟩
  ⟨before.insert handle.val next, old, next, found, named, rfl, checked, by simp, by
    intro tag ne
    simp [Std.TreeMap.getElem?_insert, Ne.symm ne]⟩

def Account.config (a : Account c styles) : LockedLog.Config :=
  {c with style := a.registration.style.ballot}

/-- Only the policy for this log position governs credential succession.
    The immutable registration still belongs to the original index. -/
def replacementContext (old : Account c styles) (policy : SignedBallot.Policy)
    (replacement : Admission.Policy) (size : Nat) : Roll.Context :=
  ({old.config with policy, replacement} : LockedLog.Config).context size 1

def ReplacementWith (policy : SignedBallot.Policy) (replacement : Admission.Policy)
    (size position : Nat) (change : Roll.Change) (old next : Account c styles) : Prop :=
  change.position.toNat = position ∧
  Roll.Chain (replacementContext old policy replacement size) old.registration.leaf.handle old.current
    [change] next.current ∧
  Admission.step replacement old.admission (.replace change.effect) = .ok next.admission

/-- Consume an already authenticated change only at the position being
    scanned. Its chain checks the old id, authority exclusion and cutoff. -/
def replaceWith (table : Accounts c styles) (policy : SignedBallot.Policy)
    (replacement : Admission.Policy) (size position : Nat) (change : Roll.Change) :
    Check (Updated table change.handle (ReplacementWith policy replacement size position change)) := do
  require (size < 2^64) "limits.exceeded"
  if atIndex : change.position.toNat = position then
    match found : table[change.handle.val]? with
    | none => throw "amend.credential"
    | some old =>
      if named : old.registration.leaf.handle = change.handle then
        let chain ← Roll.replay (replacementContext old policy replacement size)
          old.registration.leaf.handle old.current [change]
        match admitted : Admission.step replacement old.admission (.replace change.effect) with
        | .error e => throw e
        | .ok state =>
          return update table change.handle old found named chain.val state
            ⟨atIndex, chain.property, admitted⟩
      else throw "amend.credential"
  else throw "amend.credential"

def Replacement (size position : Nat) (change : Roll.Change) (old next : Account c styles) : Prop :=
  ReplacementWith c.policy c.replacement size position change old next

def replace (table : Accounts c styles) (size position : Nat) (change : Roll.Change) :
    Check (Updated table change.handle (Replacement size position change)) :=
  replaceWith table c.policy c.replacement size position change

def Ballot (work : ContestRandomness.Budget) (entry : LogEntry) (item : LockedLog.Earlier)
    (h : BallotHeader) (old next : Account c styles) : Prop :=
  BallotHeader.bind c.version c.history.code entry item.header = .ok h ∧
  next.current = old.current ∧ h.state = 0 ∧
  Nonempty (SignedBallot.Checked (LockedLog.earlierSnapshot old.config old.registration.leaf
    old.current.id h.revision) c.policy work ⟨item.credential, entry, item.header, item.parts⟩) ∧
  Admission.step c.replacement old.admission (.ballot h.revision) = .ok next.admission

/-- Consume the full credential and encrypted parts under the current
    account. The caller supplies the binding for this exact entry and body. -/
def ballot (table : Accounts c styles) (work : ContestRandomness.Budget)
    (entry : LogEntry) (item : LockedLog.Earlier) (h : BallotHeader)
    (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h) :
    Check (Updated table h.handle (Ballot work entry item h)) := do
  if state : h.state = 0 then
    match found : table[h.handle.val]? with
    | none => throw "ballot.handle"
    | some old =>
      if named : old.registration.leaf.handle = h.handle then
        let snapshot := LockedLog.earlierSnapshot old.config old.registration.leaf old.current.id h.revision
        let checked ← SignedBallot.verifyBound snapshot c.policy work
          ⟨item.credential, entry, item.header, item.parts⟩ h bound
        require (checked.originOK old.registration.leaf.credentialId) "credential.type"
        match admitted : Admission.step c.replacement old.admission (.ballot h.revision) with
        | .error e => throw e
        | .ok final =>
          return update table h.handle old found named old.current final
            ⟨bound, rfl, state, ⟨checked⟩, admitted⟩
      else throw "ballot.handle"
  else throw "ballot.state"

end SafeVote.Format2.Audit
