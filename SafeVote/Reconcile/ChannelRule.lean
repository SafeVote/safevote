import SafeVote.Reconcile.Selection

/-! Synthetic five-channel close profiles. Rows are in private source order:
the two remote admissions, the two mail returns, in-person, backup and provisional.
The sparse profile retains the backup and provisional grants but has no returns
or decisions in those books. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile Selection

/-- The seven original signed inventory cases. -/
def rules : List (Nat × Bool × Bool) :=
  (List.range 5).map (fun n => (n, false, false)) ++ [(4, true, false), (4, false, true)]

/-- Full approved, sparse with two empty books, or full with provisional refusal. -/
def shapes : List (Bool × Bool) := [(false,false), (true,false), (false,true)]

/-- Every pinned rotation offers the same three private alternatives. -/
def catalogue : List (Nat × Bool × Bool) :=
  (List.range 5).flatMap fun rotation => shapes.map (fun shape => (rotation,shape))

def expectedCount (sparse : Bool) : Nat := if sparse then 5 else 7

/-- Names which the private sources may choose independently. References always
come from the corresponding namespace, so relabeling a source must also
relabel every reference to its entries. -/
private structure Names where
  definition : String
  election : String
  person : String
  reviewers : List String
  grants : List String
  returns : List String

private def canonical : Names :=
  ⟨"definition", "election", "elector", ["office-a","office-b"],
    (List.range 6).map (fun n => "grant-" ++ toString n),
    (List.range 7).map (fun n => "return-" ++ toString n)⟩

private def offices : List Channel := [.mail,.inPerson,.backup,.provisional]

private def snapshot (rotation : Nat) (sparse rejected : Bool) (names : Names)
    (vectors : List (List Cipher)) : Snapshot := Id.run do
  let grantSpecs : List (Channel × Nat × Nat) :=
    [(.remote,10,15),(.remote,15,20)] ++ offices.map (fun c => (c,10,20))
  let grants := names.grants.zipWith (fun token (ch,lo,hi) =>
    (⟨token,names.person,ch,lo,hi⟩ : Grant)) grantSpecs
  let plan : Plan := ⟨names.election, "priority", 10, 20,
    channels.drop rotation ++ channels.take rotation, names.reviewers,
    [⟨names.person,"ward","west",true⟩], grants⟩
  -- Grant position, serial and receipt time, in canonical return order.
  let rows : List (Nat × Nat × Nat) :=
    [(0,1,11),(1,2,16),(2,1,11),(2,2,12),(3,1,11),(4,1,11),(5,1,11)]
  let submissions := ((rows.take (expectedCount sparse)).zip (names.returns.zip vectors)).filterMap
    fun ((i,serial,received),id,vector) => grants[i]?.map fun g =>
      ⟨⟨names.election,id,names.person,"ward","west",g.channel,g.token,g.since,serial,received⟩,
        vector⟩
  let reviews := if sparse then [] else names.reviewers.map fun reviewer =>
    ⟨names.election, names.returns[6]?.getD "", names.person, reviewer, !rejected, "checked"⟩
  return ⟨names.definition,"ward","west",2,plan,submissions,reviews⟩

private def shaped (sparse : Bool) (vectors : List (List Cipher)) : Bool :=
  vectors.length == expectedCount sparse && vectors.all (fun v => v.length == 2)

private def selected (s : Snapshot) : Except String (List (Nat × List Cipher)) := do
  let batch ← Reconcile.check s.plan (s.submissions.map Submission.row) s.reviews
  let ids := s.submissions.map (fun sub => sub.row.id)
  return (Selection.winners s batch).map (fun sub => (ids.idxOf sub.row.id, sub.vector))

/-- Evaluate the shared reconciliation and selection rules on anonymous inputs.
Group checks belong to the caller validating the public ciphertexts. -/
def product (rotation : Nat) (sparse rejected : Bool) (vectors : List (List Cipher)) :
    Except String (List Cipher) :=
  if catalogue.contains (rotation,sparse,rejected) then
    if shaped sparse vectors then
      (selected (snapshot rotation sparse rejected canonical vectors)).map
        (fun picked => Columns.combine 2 (picked.map Prod.snd))
    else .error "invalid-vector"
  else .error "invalid-channel-rule"

private def matchesProfile (rotation : Nat) (sparse rejected : Bool) (s : Snapshot) : Bool := Id.run do
  let [elector] := s.plan.roll | return false
  let vectors := s.submissions.map Submission.vector
  let names : Names := ⟨s.definition,s.plan.election,elector.person,s.plan.reviewers,
    s.plan.grants.map Grant.token,s.submissions.map (fun sub => sub.row.id)⟩
  return validId s.definition && s.definition != s.plan.election && names.reviewers.length == 2 &&
    names.grants.length == 6 && decide (s = snapshot rotation sparse rejected names vectors)

/-- Compare the entire private profile up to renaming, including the links
from reviews to returns and from returns to grants. Then compare the selected
positions and vectors on both independently checked snapshots. -/
def accepts (rotation : Nat) (sparse rejected : Bool) (s : Snapshot) : Bool :=
  catalogue.contains (rotation,sparse,rejected) && shaped sparse (s.submissions.map Submission.vector) &&
    matchesProfile rotation sparse rejected s &&
    match selected s, selected (snapshot rotation sparse rejected canonical
      (s.submissions.map Submission.vector)) with
    | .ok realRows, .ok anonymousRows => decide (realRows = anonymousRows)
    | _, _ => false

/-- Acceptance ties the public product to the winning ciphertexts of the
original private snapshot, including the check on that snapshot's inputs. -/
theorem accepts_product {rotation : Nat} {sparse rejected : Bool} {s : Snapshot}
    (accepted : accepts rotation sparse rejected s = true) :
    ∃ b, Reconcile.check s.plan (s.submissions.map Submission.row) s.reviews = .ok b ∧
      product rotation sparse rejected (s.submissions.map Submission.vector) =
        .ok (Columns.combine 2 ((Selection.winners s b).map Submission.vector)) := by
  unfold accepts at accepted
  simp only [Bool.and_eq_true] at accepted
  obtain ⟨⟨⟨rule,shape⟩,_⟩,same⟩ := accepted
  cases actual : Reconcile.check s.plan (s.submissions.map Submission.row) s.reviews with
  | error err =>
    simp [selected, actual, Bind.bind, Except.bind] at same
  | ok b =>
    refine ⟨b, rfl, ?_⟩
    cases anon : selected (snapshot rotation sparse rejected canonical
      (s.submissions.map Submission.vector)) with
    | error err =>
      rw [anon] at same
      simp [selected, actual, Bind.bind, Except.bind, pure, Except.pure] at same
    | ok rows =>
      rw [anon] at same
      simp only [selected, actual, Bind.bind, Except.bind, pure, Except.pure,
        decide_eq_true_eq] at same
      unfold product
      rw [rule, shape]
      simp only [ite_true, anon, Except.map, ← same, List.map_map, Function.comp_def]

end SafeVote.Reconcile.ChannelProof
