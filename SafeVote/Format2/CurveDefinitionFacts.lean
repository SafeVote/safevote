import SafeVote.Format2.Definition

/-! The preview's P-384 choice is present in the exact pinned definition
bytes. An ordinary integer verification result has a different suite index. -/
namespace SafeVote.Format2.Definition
open Cbor Profile

theorem CurveDraft.signedSuite {pin raw} (draft : CurveDraft pin raw) :
    ∃ fields : List Value, raw = Cbor.encode (.array fields) ∧
      fields[1]? = some (.text SuiteSpec.p384.id.val) := by
  have parsed := draft.parsed
  have canonical := draft.canonical
  generalize draft.value = value at parsed canonical
  unfold parse at parsed
  obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
  conv at parsed => lhs; whnf
  split at parsed
  · obtain ⟨sid, tok, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨_, selected, _⟩ := Profile.Checked.bind_ok.mp parsed
    have same := beq_iff_eq.mp (Profile.Checked.require_ok.mp selected)
    refine ⟨_, canonical, ?_⟩
    simp [token_value tok, same, Nonce.Suite.spec]
  · cases parsed

end SafeVote.Format2.Definition
