import SafeVote.Format2.OpenStore

/-! # Witnessed prefixes used by the open-election store -/
namespace SafeVote.Format2.OpenStore
open Profile
open Lean (Json toJson)

/-- Each checkpoint was authenticated under the definition pinned by this call.
    The later signed entries reproduce the old witnessed root at its old size. -/
structure Continuous {pin code x y} (prior : OpenAdmission.Checked pin code x)
    (current : OpenAdmission.Checked pin code y) : Prop where
  priorSigned : prior.definition.election.authorities.trust.verify x.rules.note =
    .ok prior.verified.view.witnessed.log
  currentSigned : current.definition.election.authorities.trust.verify y.rules.note =
    .ok current.verified.view.witnessed.log
  size : prior.verified.view.witnessed.log.checkpoint.size ≤ current.verified.view.witnessed.log.checkpoint.size
  entries : y.rules.entries.take prior.verified.view.witnessed.log.checkpoint.size = x.rules.entries
  priorRoot : Log.mth (y.rules.entries.take prior.verified.view.witnessed.log.checkpoint.size) =
    prior.verified.view.witnessed.log.checkpoint.root
  currentRoot : Log.mth y.rules.entries = current.verified.view.witnessed.log.checkpoint.root

private theorem witnessed_prefix {pin code x y} (prior : OpenAdmission.Checked pin code x)
    (current : OpenAdmission.Checked pin code y)
    (ok : LockedLog.rawPrefix x.rules.entries y.rules.entries = true) :
    Continuous prior current := by
  have kept := LockedLog.rawPrefix_ok ok
  have length := congrArg List.length kept
  rw [List.length_take] at length
  refine ⟨prior.head.1, current.head.1, ?_, ?_, ?_, current.head.2.2⟩
  · rw [← prior.head.2.1, ← current.head.2.1]
    omega
  · rwa [← prior.head.2.1]
  · rw [← prior.head.2.1, kept]
    exact prior.head.2.2

/-- The sizes and roots returned to the store are those of the exact decoded
    entry sequences, and both notes authenticate the checkpoints. -/
theorem prefixReport_ok {pin code x y} {prior : OpenAdmission.Checked pin code x}
    {current : OpenAdmission.Checked pin code y} {reply : String}
    (ok : prefixReport prior current = .ok reply) :
    Continuous prior current ∧ reply = (Json.mkObj [
      ("size",toJson y.rules.entries.length),
      ("root",toJson (Hash.Sha256.Hex.encode (Log.mth y.rules.entries))),
      ("replacements",toJson current.verified.view.witnessed.changes.length),
      ("priorSize",toJson x.rules.entries.length),
      ("priorRoot",toJson (Hash.Sha256.Hex.encode (Log.mth x.rules.entries))),
      ("priorReplacements",toJson prior.verified.view.witnessed.changes.length)]).compress := by
  unfold prefixReport at ok
  split at ok
  · rename_i kept
    refine ⟨witnessed_prefix prior current kept, ?_⟩
    rw [prior.head.2.1, prior.head.2.2, current.head.2.1, current.head.2.2]
    exact (Except.ok.inj ok).symm
  · contradiction

/-- Success of the store's byte-level prefix command binds the two histories in
    the request to its external pins. Equality of tips is allowed. A later fork
    or storage rollback outside the supplied histories is outside this claim. -/
theorem prefix_ok {mode definition election input reply}
    (ok : «prefix» mode definition election input = .ok reply) :
    mode = 0 ∧ ∃ pin code first cursor x y,
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      (PacketReader.frame DefinitionWire.maxBytes).run
        { input, remaining := DefinitionWire.maxBytes } = .ok (first, cursor) ∧
      AdmissionWire.read first = .ok x ∧
      AdmissionWire.read (input.extract cursor.pos input.size) = .ok y ∧
      ∃ prior : OpenAdmission.Checked pin code x, ∃ current : OpenAdmission.Checked pin code y,
        check pin code x = .ok prior ∧ check pin code y = .ok current ∧
        prefixReport prior current = .ok reply ∧ Continuous prior current := by
  unfold «prefix» at ok
  obtain ⟨_, test, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨pin, pinRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨code, codeRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨⟨first,cursor⟩, frameRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨x, oldRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨y, newRead, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨prior, before, ok⟩ := Checked.bind_ok.mp ok
  obtain ⟨current, after, report⟩ := Checked.bind_ok.mp ok
  exact ⟨eq_of_beq (Checked.require_ok.mp test), pin, code, first, cursor, x, y,
    pinRead, codeRead, frameRead, oldRead, newRead, prior, current, before, after,
    report, (prefixReport_ok report).1⟩

end SafeVote.Format2.OpenStore
