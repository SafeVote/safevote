import SafeVote.Format2.AdmissionWire
import SafeVote.Format2.ClockCommand
import SafeVote.Format2.DefinitionReport
import SafeVote.Format2.MixInput

/-! Authenticate an unamended pre-close SVA1 for the integer open tally preview.
    The common admission audit consumes the full roll and ballot evidence,
    including any credential replacement attachments at their log positions. -/
namespace SafeVote.Format2.OpenAdmission
open Profile
open Lean (Json toJson)

/-- Rehearsal shared by preparation on the device and the two signed shuffle stages. -/
def binaryTest {pin raw} (d : Definition.Checked Definition.openPreviewCaps .test pin raw) : Check Unit := do
  let e := d.election
  let [c] := e.contests | throw "class.unsupported"
  require ((← ClockCommand.manualValue d.value) && e.policy.acceptance == .auto &&
    e.policy.allowed.map Subtype.val == ["voter-hybrid"] &&
    c.mixGroup?.isSome && c.kind == "measure" && c.variation == "plurality" &&
    c.shape.columns == 2 && c.shape.votesAllowed == 1 && c.shape.bound == 1 && c.shape.textCiphertexts == 0 &&
    c.canonical.map Subtype.val == ["yes","no"] && c.labels.all (·.kind == "choice"))
    "class.unsupported"

def snapshot (x : AdmissionWire.Input) : Audit.Input :=
  ⟨x.rows,x.rules.ceremony,x.rules.note,x.rules.lock,x.rules.head,x.roll,x.ballots⟩

structure Checked (pin code : Digest) (x : AdmissionWire.Input) where
  definition : Definition.Checked Definition.openPreviewCaps .test pin x.rules.locked
  verified : Audit.Checked definition code (snapshot x)
  entries : x.rows.map RollPrefix.Row.raw = x.rules.entries
  unamended : x.rules.prior = [] ∧ x.rules.changes = []
  opened : MixInput.openContests definition ≠ []

def check (pin code : Digest) (x : AdmissionWire.Input) : Check (Checked pin code x) := do
  if unchanged : x.rules.prior = [] ∧ x.rules.changes = [] then
    if entries : x.rows.map RollPrefix.Row.raw = x.rules.entries then
      let d ← Definition.read Definition.openPreviewCaps .test pin x.rules.locked
      if opened : MixInput.openContests d ≠ [] then
        let verified ← Audit.verify d code (snapshot x)
        -- Audit verifies admissions. A decision belongs to the subsequent
        -- canvass and has no body slot in this pre-close packet.
        for raw in x.rules.entries.drop (verified.result.entries.length + 1) do
          let e ← LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw
          require (e.rowType.val != "decision") "class.unsupported"
        return ⟨d, verified, entries, unchanged, opened⟩
      throw "class.unsupported"
    throw "invalid-wire"
  throw "class.unsupported"

/-- The external definition and election pins bind the audited roll head,
    whose root covers the exact leaf bytes in roll order. The account index
    also contains the accompanying credential bytes in that same order. -/
theorem Checked.pins_and_roster {pin code x} (ok : Checked pin code x) :
    sha x.rules.locked = pin.val ∧
    sha x.rules.head = ok.verified.view.locked.body.rollHeadDigest.val ∧
    ElectionContext.election pin (ContestProof.digest x.rules.head)
      ok.verified.result.digest ok.verified.result.keys = code ∧
    ok.verified.initialIndex.roster.map Audit.Registration.pair = x.roll ∧
    Log.mth (x.roll.map Prod.fst) = ok.verified.roster.head.root.val :=
  ⟨ok.definition.pinned, ok.verified.pins.2.1, ok.verified.pins.2.2,
   ok.verified.initialIndex.ordered, ok.verified.roster.root⟩

/-- The head reported here authenticates every entry supplied in the SVA1
    history, in order, under the trust policy from the pinned definition. -/
theorem Checked.head {pin code x} (ok : Checked pin code x) :
    ok.definition.election.authorities.trust.verify x.rules.note = .ok ok.verified.view.witnessed.log ∧
    x.rules.entries.length = ok.verified.view.witnessed.log.checkpoint.size ∧
    Log.mth x.rules.entries = ok.verified.view.witnessed.log.checkpoint.root := by
  refine ⟨ok.verified.view.witnessed.signed, ?_, ?_⟩
  · rw [← ok.entries,List.length_map]
    exact ok.verified.view.witnessed.length
  · rw [← ok.entries]
    exact ok.verified.view.witnessed.root

def report (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let x ← AdmissionWire.read input
  let checked ← check pin code x
  let head := checked.verified.view.witnessed.log.checkpoint
  return (Json.mkObj [("size",toJson head.size), ("root",toJson (Hash.Sha256.Hex.encode head.root))]).compress


/-- A successful byte-level command reports exactly the size and Merkle root
    of the log whose signature and entry sequence are certified by `Checked.head`. -/
theorem report_head {mode definition election input text}
    (ok : report mode definition election input = .ok text) :
    mode = 0 ∧ ∃ pin code x, ∃ v : Checked pin code x,
      DefinitionReport.digest definition = .ok pin ∧ DefinitionReport.digest election = .ok code ∧
      AdmissionWire.read input = .ok x ∧ check pin code x = .ok v ∧
      text = (Json.mkObj [("size",toJson x.rules.entries.length),
        ("root",toJson (Hash.Sha256.Hex.encode (Log.mth x.rules.entries)))]).compress := by
  unfold report at ok
  obtain ⟨_, test, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨pin, hp, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨code, hc, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨x, read, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨v, checked, ok⟩ := Profile.Checked.bind_ok.mp ok
  refine ⟨eq_of_beq (Profile.Checked.require_ok.mp test),pin,code,x,v,hp,hc,read,checked,?_⟩
  rw [v.head.2.1,v.head.2.2]
  exact (Profile.Checked.pure_ok.mp ok).symm

end SafeVote.Format2.OpenAdmission
