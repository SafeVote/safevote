import SafeVote.Format2.PrivateDraft

/-! # What the two terminal draft calls do to a stored review

The opaque runtime implements allocation and atomic swap. Identify one cell
for this review, and reason about the results of swaps on just that cell.
The propositions below do not access the cell or assume a global IO law. -/

namespace SafeVote.Format2.DraftSession
open Profile

private theorem bind_at {α β : Type} (x : BaseIO α) (f : α → BaseIO β)
    (w : Void IO.RealWorld) : (x >>= f) w = f (x w).val (x w).state := rfl

/-- Both exported entry points refuse with the same bytes and leave the
    same world, regardless of the refresh packet and signature supplied. -/
def Consumed (t : Token) (w next : Void IO.RealWorld) : Prop :=
  PrivateDraft.cancel t w = ⟨"refuse session.consumed".toUTF8, next⟩ ∧
  ∀ definition election evidence signature,
    PrivateDraft.finish t definition election evidence signature w =
      ⟨"refuse session.consumed".toUTF8, next⟩

/-- The allocated value fixes exactly which swap result constitutes a take
    of this review. Finish and cancel both return the swap's world, even
    when the first operation fails. If the immediately following swap on
    this cell sees `none`, either retry on the same token is consumed.
    Whether swaps are atomic and return those values remains a runtime fact. -/
theorem StoredReview.swap_exact
    {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credential : Bytes}
    {a : AuthenticatedDraft.Authorized v handle credential}
    {d : DraftBallot.Reviewed a.snapshot Audit.work} {r : Review}
    {start ready : Void IO.RealWorld} (stored : StoredReview a d start ready r) :
    ∃ (α : Type) (initial : α) (cell : IO.Ref (Option α)),
      IO.mkRef (some initial) start = ⟨cell, ready⟩ ∧
      ∀ w : Void IO.RealWorld,
        let take : BaseIO (Option α) := cell.swap none
        let first := take w
        let second := take first.state
        (TookReview (a := a) r.token w d ↔ first.val = some initial) ∧
        (first.val = some initial →
          PrivateDraft.cancel r.token w = ⟨"cancelled".toUTF8, first.state⟩) ∧
        (PrivateDraft.cancel r.token w).state = first.state ∧
        (∀ defn election evidence signature,
          (PrivateDraft.finish r.token defn election evidence signature w).state = first.state) ∧
        (first.val = none → Consumed r.token w first.state) ∧
        (second.val = none →
          Consumed r.token (PrivateDraft.cancel r.token w).state second.state ∧
          ∀ defn election evidence signature,
            Consumed r.token (PrivateDraft.finish r.token defn election evidence signature w).state
              second.state) := by
  obtain ⟨_, _, cell, allocated, takes⟩ := stored
  refine ⟨_, _, cell, allocated, ?_⟩
  intro w take first second
  have exhausted (u : Void IO.RealWorld) (h : (take u).val = none) :
      Consumed r.token u (take u).state := by
    unfold Consumed
    constructor
    · unfold PrivateDraft.cancel cancel
      rw [bind_at, bind_at, takes]
      dsimp [take] at h
      rw [h]
      rfl
    · intro defn election evidence signature
      rw [PrivateDraft.finish_response]
      unfold finishFrom
      rw [bind_at, takes]
      dsimp [take] at h
      rw [h]
      rfl
  have cancelState : (PrivateDraft.cancel r.token w).state = first.state := by
    unfold PrivateDraft.cancel cancel
    rw [bind_at, bind_at, takes]
    cases ((cell.swap none : BaseIO _) w).val <;> rfl
  have finishState (defn election evidence signature : Bytes) :
      (PrivateDraft.finish r.token defn election evidence signature w).state = first.state := by
    rw [PrivateDraft.finish_response]
    unfold finishFrom
    rw [bind_at, takes]
    cases ((cell.swap none : BaseIO _) w).val <;> rfl
  refine ⟨?_, ?_, cancelState, finishState, exhausted w, ?_⟩
  · unfold TookReview
    rw [takes]
  · intro full
    unfold PrivateDraft.cancel cancel
    rw [bind_at, bind_at, takes]
    dsimp [first, take] at full
    rw [full]
    rfl
  · intro empty
    have refused := exhausted first.state empty
    constructor
    · rwa [cancelState]
    · intro defn election evidence signature
      rwa [finishState]

end SafeVote.Format2.DraftSession
