import SafeVote.Profile.Checked
import SafeVote.Format2.Lifecycle
import SafeVote.Format2.SumGroups

/-! # Which ballot parts enter the integer tally?

The collector walks the lifecycle selection in roster order. Membership is
decided by the registered style, independently of the supplied part list.
Positions below are indices in the ballot lists, not log positions. -/

namespace SafeVote.Format2.SumInput
open Profile Cbor SumGroups

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {x : Lifecycle.Input}

structure Contribution where
  ballot : Canvass.Ballot
  cell : Cell
  part : Bytes

/-- Both the key and the matched entry preserve all three ballot fields. -/
private def ballotKey (b : Canvass.Ballot) := (b.position,b.handle,b.tracker)

private theorem ballotKey_eq {a b : Canvass.Ballot} :
    ballotKey a = ballotKey b ↔ a = b := by
  cases a; cases b; simp [ballotKey, and_comm, and_assoc]

attribute [local instance] lexOrd

abbrev EvidenceTable := Std.TreeMap (Nat × Bytes × Bytes) (Canvass.Ballot × LockedLog.Earlier)

private def retainFirst (table : EvidenceTable) (p : Canvass.Ballot × LockedLog.Earlier) :=
  table.insertIfNew (ballotKey p.1) p

/-- Index the zipped log and evidence once. Insertion preserves the first
occurrence, even when the input contains identical ballot references. -/
def indexEvidence (pairs : List (Canvass.Ballot × LockedLog.Earlier)) : EvidenceTable :=
  pairs.foldl retainFirst ∅

def evidenceAt (table : EvidenceTable) (b : Canvass.Ballot) := table[ballotKey b]?

private theorem fold_evidence (ps : List (Canvass.Ballot × LockedLog.Earlier)) (t : EvidenceTable)
    (b : Canvass.Ballot) :
    evidenceAt (ps.foldl retainFirst t) b =
      (evidenceAt t b).orElse (fun _ => ps.find? (fun p => p.1 == b)) := by
  induction ps generalizing t with
  | nil => simp
  | cons p ps ih =>
    rw [List.foldl_cons, ih]
    by_cases same : p.1 = b
    · rw [List.find?_cons_of_pos (by simp [same])]
      simp only [evidenceAt, retainFirst, same, Std.TreeMap.getElem?_insertIfNew]
      by_cases mem : ballotKey b ∈ t
      · simp [mem]
      · simp [mem]
    · rw [List.find?_cons_of_neg (by simp [same])]
      simp [retainFirst, evidenceAt, Std.TreeMap.getElem?_insertIfNew, ballotKey_eq, same]

theorem evidenceAt_index (pairs : List (Canvass.Ballot × LockedLog.Earlier)) (b : Canvass.Ballot) :
    evidenceAt (indexEvidence pairs) b = pairs.find? (fun p => p.1 == b) := by
  rw [indexEvidence, fold_evidence]
  simp [evidenceAt]

private def collectUsing (v : Lifecycle.Checked d code x) (contest : Token)
    (lookup : Canvass.Ballot → Option (Canvass.Ballot × LockedLog.Earlier)) :
    Check (List Contribution) := do
  let mut result := []
  for b in v.counted do
    let some (_,item) := lookup b | throw "row.missing"
    let some account := v.admitted.scan.final[b.handle]? | throw "ballot.handle"
    let leaf := account.registration.leaf
    let contests := account.registration.style.ballot.contests
    require (contests.length == item.parts.length) "ballot.part"
    if let some (_,part) := (contests.zip item.parts).find? (fun p => p.1.id == contest) then
      result := Contribution.mk b ⟨leaf.unitId,leaf.category⟩ part :: result
  return result.reverse

/-- A style's contest list is in definition order. Its display permutation
never enters the tally. An absent contest contributes no part. -/
def collect (v : Lifecycle.Checked d code x) (contest : Token) : Check (List Contribution) := do
  let evidence := x.snapshot.ballots
  require (evidence.length == v.record.ballots.length) "row.missing"
  let pairs := v.record.ballots.zip evidence
  collectUsing v contest (fun b => pairs.find? (fun p => p.1 == b))

def collectIndexed (v : Lifecycle.Checked d code x) (contest : Token) :
    Check (List Contribution) := do
  let evidence := x.snapshot.ballots
  require (evidence.length == v.record.ballots.length) "row.missing"
  let table := indexEvidence (v.record.ballots.zip evidence)
  collectUsing v contest (evidenceAt table)

@[csimp] theorem collect_eq_collectIndexed : @collect = @collectIndexed := by
  funext caps mode pin code raw d x v contest
  simp only [collect, collectIndexed, ← evidenceAt_index]

def parts (inputs : List Contribution) (g : Group) : List Bytes :=
  (inputs.filter (fun i => g.cells.contains i.cell)).map Contribution.part

variable {v : Lifecycle.Checked d code x} {id : Token} {inputs : List Contribution}

def participates (v : Lifecycle.Checked d code x) (id : Token) (b : Canvass.Ballot) : Bool :=
  (v.admitted.scan.final[b.handle]?).any fun a =>
    (a.registration.style.ballot.contests.map ContestShape.id).contains id

private theorem registered (v : Lifecycle.Checked d code x) (tag : Bytes) {account}
    (found : v.admitted.scan.final[tag]? = some account) :
    account.registration ∈ v.admitted.scan.initialIndex.roster ∧
      account.registration.leaf.handle.val = tag := by
  have fixed := v.admitted.scan.steps.registration_eq tag
  rw [found, Option.map_some] at fixed
  obtain ⟨start, initial, same⟩ := Option.map_eq_some_iff.mp fixed.symm
  obtain ⟨reg, listed, handle, rfl⟩ := (v.admitted.scan.initialIndex.lookup _ _).mp initial
  rw [← show reg = account.registration from same]
  exact ⟨listed, handle⟩

/-- The final lookup used by the collector says exactly what the initial
    roster says, even after changes of credential. -/
theorem participates_iff (v : Lifecycle.Checked d code x) (id : Token) (b : Canvass.Ballot) :
    participates v id b = true ↔
      ∃ r ∈ v.admitted.scan.initialIndex.roster, r.leaf.handle.val = b.handle ∧
        id ∈ r.style.ballot.contests.map ContestShape.id := by
  constructor
  · intro yes
    cases found : v.admitted.scan.final[b.handle]? with
    | none => simp [participates, found] at yes
    | some account =>
      obtain ⟨listed, handle⟩ := registered v b.handle found
      refine ⟨account.registration, listed, handle, ?_⟩
      simpa only [participates, found, Option.any_some, List.contains_iff_mem] using yes
  · rintro ⟨reg, listed, handle, inside⟩
    have initial := (v.admitted.scan.initialIndex.lookup b.handle reg.start).mpr
      ⟨reg, listed, handle, rfl⟩
    have fixed := v.admitted.scan.steps.registration_eq b.handle
    rw [initial, Option.map_some] at fixed
    obtain ⟨account, found, same⟩ := Option.map_eq_some_iff.mp fixed
    simp only [participates, found, Option.any_some, List.contains_iff_mem, same]
    exact inside

/-- The ballot and its supplied evidence occupy the same index. The cell
    comes from the account, the bytes from the unique registered contest slot. -/
def Source (v : Lifecycle.Checked d code x) (id : Token) (c : Contribution) : Prop :=
  ∃ (i : Nat) (item : LockedLog.Earlier), ∃ account, ∃ j : Nat,
    (v.record.ballots.zip x.snapshot.ballots).find? (fun p => p.1 == c.ballot) = some (c.ballot, item) ∧
    v.record.ballots[i]? = some c.ballot ∧ x.snapshot.ballots[i]? = some item ∧
    v.admitted.scan.final[c.ballot.handle]? = some account ∧
    account.registration ∈ v.admitted.scan.initialIndex.roster ∧
    account.registration.leaf.handle.val = c.ballot.handle ∧
    c.cell = ⟨account.registration.leaf.unitId, account.registration.leaf.category⟩ ∧
    let ids := account.registration.style.ballot.contests.map ContestShape.id
    ids.length = item.parts.length ∧ ids[j]? = some id ∧ item.parts[j]? = some c.part ∧
    ∀ k : Nat, ids[k]? = some id → k = j

private theorem paired {xs : List α} {ys : List β} {a : α} {b : β}
    (member : (a,b) ∈ xs.zip ys) : ∃ i : Nat, xs[i]? = some a ∧ ys[i]? = some b := by
  obtain ⟨i, hi, eq⟩ := List.mem_iff_getElem.mp member
  rw [List.getElem_zip] at eq
  cases eq
  exact ⟨i, List.getElem?_eq_getElem _, List.getElem?_eq_getElem _⟩

private theorem unique_slot {xs : List α} {i j : Nat} {a : α} (nd : xs.Nodup)
    (left : xs[i]? = some a) (right : xs[j]? = some a) : i = j := by
  obtain ⟨_, li⟩ := List.getElem?_eq_some_iff.mp left
  obtain ⟨_, rj⟩ := List.getElem?_eq_some_iff.mp right
  exact nd.getElem_inj.mp (li.trans rj.symm)

private theorem absent {shapes : List ContestShape} {parts : List Bytes}
    (width : shapes.length = parts.length)
    (missing : (shapes.zip parts).find? (fun p => p.1.id == id) = none) :
    id ∉ shapes.map ContestShape.id := by
  intro member
  obtain ⟨shape, inside, eq⟩ := List.mem_map.mp member
  rw [← List.map_fst_zip (Nat.le_of_eq width)] at inside
  obtain ⟨pair, hit, fst⟩ := List.mem_map.mp inside
  exact List.find?_eq_none.mp missing pair hit (by simp [fst, eq])

private def Corresponds (v : Lifecycle.Checked d code x) (id : Token)
    (bs : List Canvass.Ballot) (cs : List Contribution) : Prop :=
  cs.map Contribution.ballot = bs.filter (participates v id) ∧ ∀ c ∈ cs, Source v id c

theorem collect_ok (ok : collect v id = .ok inputs) :
    inputs.map Contribution.ballot = v.counted.filter (participates v id) ∧
    ∀ c ∈ inputs, Source v id c := by
  unfold collect collectUsing at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨acc, loop, done⟩ := Profile.Checked.bind_ok.mp ok
  have output : acc.reverse = inputs := Profile.Checked.pure_ok.mp done
  subst inputs
  refine Profile.Checked.forIn_ok (inv := fun rest (a : List Contribution) =>
    ∀ tail, Corresponds v id rest tail → Corresponds v id v.counted (a.reverse ++ tail))
    (post := fun a => Corresponds v id v.counted a.reverse) ?_ ?_ _ _ _ (by simp) loop
  · intro b rest a r ih step
    dsimp only at step
    split at step
    next parent item itemFound =>
      have same : parent = b := eq_of_beq (List.find?_some
        (p := fun p : Canvass.Ballot × LockedLog.Earlier => p.1 == b) itemFound)
      subst parent
      split at step
      next account found =>
        obtain ⟨_, width, step⟩ := Profile.Checked.bind_ok.mp step
        have len := eq_of_beq (Profile.Checked.require_ok.mp width)
        split at step
        next shape part picked =>
          have matchId : shape.id = id := eq_of_beq (List.find?_some
            (p := fun p : ContestShape × Bytes => p.1.id == id) picked)
          obtain ⟨j, atShape, atPart⟩ := paired (List.mem_of_find?_eq_some picked)
          have slot : (account.registration.style.ballot.contests.map ContestShape.id)[j]? = some id := by
            rw [List.getElem?_map, atShape]
            exact congrArg some matchId
          obtain ⟨i, atBallot, atEvidence⟩ := paired (List.mem_of_find?_eq_some itemFound)
          have yes : participates v id b = true := by
            simp only [participates, found, Option.any_some, List.contains_iff_mem]
            exact List.mem_of_getElem? slot
          let c : Contribution :=
            ⟨b, ⟨account.registration.leaf.unitId, account.registration.leaf.category⟩, part⟩
          obtain ⟨listed, handle⟩ := registered v b.handle found
          have src : Source v id c :=
            ⟨i, item, account, j, itemFound, atBallot, atEvidence, found, listed, handle, rfl,
              by simpa using len, slot, atPart,
              fun _ hk => unique_slot account.registration.style.ballot.unique hk slot⟩
          rw [← Profile.Checked.pure_ok.mp step]
          intro tail ht
          have together : Corresponds v id (b :: rest) (c :: tail) := by
            simpa [Corresponds, List.filter_cons, yes, c] using And.intro ht.1 (And.intro src ht.2)
          simpa [List.reverse_cons, List.append_assoc, c] using ih _ together
        next missing =>
          have none : (account.registration.style.ballot.contests.zip item.parts).find?
              (fun p => p.1.id == id) = none := by
            cases heq : (account.registration.style.ballot.contests.zip item.parts).find?
                (fun p => p.1.id == id) with
            | none => rfl
            | some pair => exact (missing pair.1 pair.2 heq).elim
          have no : participates v id b = false := by
            simp only [participates, found, Option.any_some, Bool.eq_false_iff]
            exact fun h => absent len none (List.contains_iff_mem.mp h)
          rw [← Profile.Checked.pure_ok.mp step]
          intro tail ht
          apply ih tail
          simpa [Corresponds, List.filter_cons, no] using ht
      next => contradiction
    next => contradiction
  · intro acc inv
    simpa using inv [] (by simp [Corresponds])

end SafeVote.Format2.SumInput
