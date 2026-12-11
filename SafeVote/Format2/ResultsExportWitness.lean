import SafeVote.Format2.Definition
import SafeVote.Format2.PacketReader

/-! Witnessed placement of a signed results export after a verified tally checkpoint.
    The trusted log authorities and earlier checkpoint come from the same tally replay. -/
namespace SafeVote.Format2.ResultsExportWitness
open Cbor Profile

private abbrev Path := { items : List Digest // 0 ≤ items.length ∧ items.length ≤ 64 }
structure Evidence where
  index : UInt64
  note : { bytes : Bytes // bytes.size ≤ Log.maxNoteBytes }
  inclusion : Path
  consistency : Path

private def codec : Codec Evidence :=
  let path := Codec.list (Codec.bytes 32) 0 64
  (Codec.record (.field .uint64 (.field (.bytesUpTo Log.maxNoteBytes)
    (.field path (.field path .nil))))).iso
    (fun (index,note,inc,cons,()) => ⟨index,note,inc,cons⟩)
    (fun w => (w.index,w.note,w.inclusion,w.consistency,()))

-- A digest is 34 encoded bytes. The remaining fields use at most 32 header bytes.
def maxBytes := Log.maxNoteBytes + 128 * 34 + 32

structure Located (trust : Log.CheckpointTrust) (tally : Log.Checkpoint) (entry : Bytes)
    (raw : Bytes) where
  evidence : Evidence
  verified : Log.Verified
  canonical : raw = codec.encode evidence
  afterTally : tally.size ≤ evidence.index.toNat
  included : trust.receipt entry evidence.index.toNat (evidence.inclusion.val.map Subtype.val)
    evidence.note.val = .ok verified
  extendsTally : Log.verifyAppend tally verified.checkpoint
    (evidence.consistency.val.map Subtype.val) = .ok ()

def verify (trust : Log.CheckpointTrust) (tally : Log.Checkpoint) (entry raw : Bytes) :
    Check (Located trust tally entry raw) := do
  require (raw.size ≤ maxBytes) "limits.exceeded"
  require (withinNodes raw 134 1 0) "limits.exceeded"
  match decoded : codec.decode ⟨4,maxBytes⟩ raw with
  | .error e => throw e.code
  | .ok w =>
    if after : tally.size ≤ w.index.toNat then
      match receipt : trust.receipt entry w.index.toNat (w.inclusion.val.map Subtype.val) w.note.val with
      | .error reason => throw reason
      | .ok v =>
        match consistent : Log.verifyAppend tally v.checkpoint (w.consistency.val.map Subtype.val) with
        | .error reason => throw reason
        | .ok () => return ⟨w,v,codec.encode_of_decode decoded,after,receipt,consistent⟩
    else throw "log.consistency"

end SafeVote.Format2.ResultsExportWitness
