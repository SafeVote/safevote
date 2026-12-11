import SafeVote.Format2.Receipt
import SafeVote.Format2.AdmissionReport
import SafeVote.Format2.AmendedSource

/-! Pre-close lookup in an authenticated SVA1. Presence records admission at
    the witnessed checkpoint; the closing canvass selects the counted ballots. -/
namespace SafeVote.Format2.AdmissionReceipt
open Profile
open Lean (Json toJson)

abbrev maxBytes := Receipt.maxBytes

def locate (rows : List AmendedScan.Receipt) (tracker : Digest) (revision : UInt64) :=
  Receipt.locate rows (fun r => r.tracker.val) (fun r => r.header.revision) tracker revision

/-- A successful lookup fixes the tracker's signed statement, exact revision,
    original entry position and admitted evidence item under these trust pins. -/
theorem signed_presence {mode : Definition.Mode} {pin code : Digest} {x : AdmissionWire.Input}
    (v : AdmissionReport.Checked mode pin code x) {tracker : Digest} {revision : UInt64} {ballot : AmendedScan.Receipt} (h : locate v.receipts tracker revision = .found ballot) :
    ballot.header.revision = revision ∧
      ∃ (i : Nat) (entry : LogEntry) (item : LockedLog.Earlier), v.receipts[i]? = some ballot ∧
        x.rules.entries[ballot.position]? = some (LogEntry.codec.encode entry) ∧
        x.ballots[i]? = some item ∧ item.header = BallotHeader.codec.encode ballot.header ∧
        entry.id = tracker ∧ entry.critical = true ∧ entry.bodyDigest.val = sha item.header ∧
        entry.publicFields = ballot.header.publicFields := by
  obtain ⟨inside,key,rev⟩ := Receipt.found_mem (rows := v.receipts)
    (key := fun r => r.tracker.val) (number := fun r => r.header.revision) (tracker := tracker)
    (revision := revision) (r := ballot) h
  obtain ⟨i,index⟩ := List.mem_iff_getElem?.mp inside
  obtain ⟨entry,item,pos,atItem,_,⟨source⟩⟩ := v.trace.source index
  obtain ⟨_,critical,_,header,digest,_,fields,_⟩ := source.bound
  change ballot.tracker.val = tracker.val at key
  exact ⟨rev,i,entry,item,index,pos,atItem,header,
    source.tracker.symm.trans (Subtype.ext key),critical,digest,fields⟩

def status (rows : List AmendedScan.Receipt) (tracker : Digest) (revision : UInt64) : String :=
  match locate rows tracker revision with
  | .found _ => "present"
  | .missing => "missing"
  | .mismatch => "mismatch"

def check (mode : UInt32) (definitionPin electionCode input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let q ← Receipt.request definitionPin electionCode input
  let x ← AdmissionWire.read q.record
  let v ← AdmissionReport.verify (if mode == 0 then .test else .live) q.pin q.code x
  let cp := v.timeline.checkpoint.checkpoint
  return (Json.mkObj [("root",toJson (Hash.Sha256.Hex.encode cp.root)),("size",toJson cp.size),
    ("status",toJson (status v.receipts q.tracker q.revision))]).compress

end SafeVote.Format2.AdmissionReceipt
