import SafeVote.Core

namespace SafeVote.Remote

/-- Private reference model. The host supplies a frozen, oldest-first sequence
    of already-authorized submissions. All three fields are opaque test handles. -/
structure Submission where
  election : String
  credential : String
  ballot : String
  deriving DecidableEq

structure History (election : String) where
  submissions : List Submission
  distinctBallots : (submissions.map Submission.ballot).Nodup
  inElection : ∀ s ∈ submissions, s.election = election

def checkHistory (election : String) (xs : List Submission) : Except String (History election) :=
  if xs.length > 1024 then .error "batch-limit"
  else if !(validId election && xs.all (fun s => validId s.credential && validId s.ballot)) then
    .error "invalid-remote-id"
  else if he : ∀ s ∈ xs, s.election = election then
    if hd : (xs.map Submission.ballot).Nodup then .ok ⟨xs, hd, he⟩
    else .error "duplicate-record"
  else .error "election-mismatch"

theorem checked_submissions {election : String} {xs : List Submission} {h : History election}
    (ok : checkHistory election xs = .ok h) : h.submissions = xs := by
  unfold checkHistory at ok
  repeat' split at ok
  all_goals cases ok
  rfl

/-- Final submissions, kept in their original relative order. -/
def effective (xs : List Submission) : List Submission :=
  let newestFirst := xs.reverse
  xs.filter fun s => decide (newestFirst.find? (fun r => r.credential == s.credential) = some s)

theorem effective_sublist (xs : List Submission) : (effective xs).Sublist xs :=
  List.filter_sublist

theorem mem_effective_iff (s : Submission) (xs : List Submission) :
    s ∈ effective xs ↔ xs.reverse.find? (fun r => r.credential == s.credential) = some s := by
  simp only [effective, List.mem_filter, decide_eq_true_eq, and_iff_right_iff_imp]
  intro h
  exact List.mem_reverse.mp (List.mem_of_find?_eq_some h)

/-- A valid new authorization always becomes effective for its credential. -/
theorem last_effective (xs : List Submission) (s : Submission) :
    s ∈ effective (xs ++ [s]) := by simp [mem_effective_iff]

private theorem equal_of_same_credential {xs : List Submission} {a b : Submission}
    (ha : a ∈ effective xs) (hb : b ∈ effective xs) (hc : a.credential = b.credential) : a = b := by
  have ha' := (mem_effective_iff a xs).mp ha
  rw [hc, (mem_effective_iff b xs).mp hb] at ha'
  exact (Option.some.inj ha').symm

/-- No two positions in the effective set carry the same credential. -/
theorem credentials_unique (h : History election) :
    ((effective h.submissions).map Submission.credential).Nodup := by
  have distinct := ((effective_sublist h.submissions).map Submission.ballot).nodup h.distinctBallots
  rw [List.Nodup, List.pairwise_map] at distinct ⊢
  exact distinct.imp_of_mem fun ha hb hne hc => hne (congrArg Submission.ballot
    (equal_of_same_credential ha hb hc))

/-- Every credential represented in the input has an effective submission. -/
theorem credentials_preserved (xs : List Submission) (tag : String) :
    tag ∈ (effective xs).map Submission.credential ↔ tag ∈ xs.map Submission.credential := by
  constructor
  · intro h
    exact ((effective_sublist xs).map Submission.credential).subset h
  · intro h
    obtain ⟨s, hs, htag⟩ := List.mem_map.mp h
    cases hf : xs.reverse.find? (fun r => r.credential == tag) with
    | none =>
      have hn := List.find?_eq_none.mp hf s (List.mem_reverse.mpr hs)
      simp [htag] at hn
    | some last =>
      have hl : last.credential = tag := by simpa using List.find?_some hf
      exact List.mem_map.mpr ⟨last, (mem_effective_iff last xs).mpr (hl ▸ hf), hl⟩

end SafeVote.Remote
