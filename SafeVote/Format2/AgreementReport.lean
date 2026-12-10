import SafeVote.Format2.AmendedAgreement
import SafeVote.Log.Times

/-! # Per-source checkpoint attestations after two complete replays

Keep valid cosignature renewals visible, even when the entries agree.
Origin and signer names are bytes. Source labels, retrieval time and a
trusted clock belong to the caller and never enter this report. -/
namespace SafeVote.Format2.AgreementReport
open Lean (Json toJson)
open Profile

private def hex (b : Bytes) := toJson (Hash.Sha256.Hex.encode b)

private def witness (w : Log.WitnessTime) : Json :=
  Json.mkObj [("index", toJson w.index), ("name", hex w.name), ("signedAt", toJson w.signedAt)]

private def checkpoint {trust : Log.CheckpointTrust} {note : Bytes} {v : Log.Verified}
    (signed : trust.verify note = .ok v) : Json :=
  let times := trust.times note v signed
  Json.mkObj [("origin", hex v.checkpoint.origin), ("size", toJson v.checkpoint.size),
    ("root", hex v.checkpoint.root), ("intakeSignedAt", toJson times.intakeSignedAt),
    ("witnesses", toJson (times.witnesses.map witness))]

private def ordinary {m p c} (v : TallyReport.View m p c) : Json :=
  Json.mkObj [("throughCanvass", checkpoint v.closed.admitted.view.witnessed.signed),
    ("final", checkpoint v.tally.anchored.signed)]

private def amended {m p c} (v : AmendedTally.View m p c) : Json :=
  let pins := DefinitionTimeline.verifyRows_pins v.closed.audit.replayed
  Json.mkObj [("throughCanvass", checkpoint pins.signed),
    ("final", checkpoint v.tally.anchored.signed)]

private def render (left right : Json) : String :=
  (Json.mkObj [("left", left), ("right", right)]).compress

def check := TallyReport.compareWith (fun a b => render (ordinary a) (ordinary b))
def checkAmended := AmendedAgreement.compareWith (fun a b => render (amended a) (amended b))

@[export safevote_lean_agreement_report_v1]
def reply (mode : UInt32) (input : Bytes) : String :=
  TallyReport.respondPair TallyWire.maxBytes check mode input

@[export safevote_lean_amended_agreement_report_v1]
def replyAmended (mode : UInt32) (input : Bytes) : String :=
  TallyReport.respondPair DefinitionWire.maxBytes checkAmended mode input

end SafeVote.Format2.AgreementReport
