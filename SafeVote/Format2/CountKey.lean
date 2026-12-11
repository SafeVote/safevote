import SafeVote.Format2.RecordCommand
import SafeVote.Format2.SumProducer

/-! # Count-key enrollment for the single-signature test recorder

The closed record authenticates the authority roster under both election pins.
The local producer emits a single signer index, so the key holder needs the
digest of the record key at that index and a quorum satisfied by one signer.
-/
namespace SafeVote.Format2.CountKey
open Profile

def enrolled (a : Authorities.Block) (expected : Digest) : Bool :=
  Close.threshold a "canvass" == 1 &&
    ((Close.recordKeys a "canvass")[RecordCommand.signerIndex.toNat]?).any
      (fun key => sha key == expected.val)

theorem enrolled_iff (a : Authorities.Block) (expected : Digest) :
    enrolled a expected = true ↔ Close.threshold a "canvass" = 1 ∧
      ∃ key, (Close.recordKeys a "canvass")[RecordCommand.signerIndex.toNat]? = some key ∧
        sha key = expected.val := by
  unfold enrolled
  cases (Close.recordKeys a "canvass")[RecordCommand.signerIndex.toNat]? <;> simp

/-- For a checked count row signed at the producer's index, the key whose
    signature the count quorum verified has the independently supplied digest. -/
theorem checked_signature {a : Authorities.Block} {expected code : Digest} {version : UInt64}
    {entry : LogEntry} {raw sig : Bytes} (ok : enrolled a expected = true)
    (row : CountRow.Checked a version code entry raw)
    (member : (RecordCommand.signerIndex, sig) ∈ row.body.signatures) :
    ∃ key, (Close.recordKeys a "canvass")[RecordCommand.signerIndex.toNat]? = some key ∧
      sha key = expected.val ∧ Close.recordSignature CountRow.context key
        (CountRow.signingInput version code row.body) sig = true := by
  obtain ⟨key, slot, digest⟩ := ((enrolled_iff ..).mp ok).2
  obtain ⟨actual, found, verified⟩ := row.quorum.verified _ member
  have same : actual = key := Option.some.inj (found.symm.trans slot)
  exact ⟨key, slot, digest, same ▸ verified⟩

def maxBytes := 32 + TallyWire.maxBytes

/-- A 32-byte key digest followed by the closed SVT1 through EOF. -/
def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (32 < input.size) "invalid-wire"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let expected ← DefinitionReport.digest (input.extract 0 32)
  let closed ← SumProducer.read pin code (input.extract 32 input.size)
  require (enrolled closed.definition.election.authorities expected) "row.signature"
  return "{\"check\":\"enrolled\"}"

end SafeVote.Format2.CountKey
