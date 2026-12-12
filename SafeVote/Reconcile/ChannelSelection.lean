import SafeVote.Reconcile
import SafeVote.Format2.AmendedTally

/-! Match the remote winners of private cross-channel reconciliation to the
    ballots selected by the authenticated canvass. The two records can order
    the same trackers differently. -/
namespace SafeVote.Reconcile.ChannelSelection

variable {mode : Format2.Definition.Mode} {pin code : Format2.Digest}

def selectedTrackers (view : Format2.AmendedTally.View mode pin code) : List String :=
  view.closed.selected.map fun ballot => Hash.Sha256.Hex.encode ballot.tracker.val

def remoteTrackers (batch : Batch) : List String :=
  ((effective batch).filter fun row => row.channel == .remote).map Return.id

def check (view : Format2.AmendedTally.View mode pin code) (batch : Batch) : Except String Unit :=
  if (selectedTrackers view).mergeSort = (remoteTrackers batch).mergeSort then .ok ()
  else .error "selection-mismatch"

/-- Every selected remote tracker occurs on both sides with the same multiplicity. -/
theorem check_perm {view : Format2.AmendedTally.View mode pin code} {batch : Batch}
    (accepted : check view batch = .ok ()) :
    (selectedTrackers view).Perm (remoteTrackers batch) := by
  unfold check at accepted
  split at accepted
  · rename_i same
    have sorted := List.mergeSort_perm (selectedTrackers view) (fun a b => decide (a ≤ b))
    rw [same] at sorted
    exact sorted.symm.trans (List.mergeSort_perm _ _)
  · contradiction

end SafeVote.Reconcile.ChannelSelection
