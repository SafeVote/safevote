import SafeVote.Format2.DraftSelection
import SafeVote.Format2.DraftRefresh

/-! # Private test-only adapter shared by native and browser clients

No command line, files, signing keys or live election mode. The host
passes independent pins, supplies entropy and signs only after review.
The public evidence verifier does not import this adapter. -/
namespace SafeVote.Format2.PrivateDraft
open Profile

private def refusal (e : String) := ("refuse " ++ e).toUTF8

private def framed (b : Bytes) := fixed 4 b.size ++ b

def submission (d : DraftSession.Completed) : Bytes :=
  let fields := "SVB1".toUTF8 ++ framed (LogEntry.codec.encode d.entry) ++
    framed d.body.header ++ framed d.body.credential ++ fixed 4 d.body.parts.length
  d.body.parts.foldl (fun out part => out ++ framed part) fields

private def withAuthorization {α : Type} (definition election voter credential evidence : Bytes)
    (run : ∀ {pin code x handle} {v : AdmissionReport.Checked .test pin code x false},
      AuthenticatedDraft.Authorized v handle credential → Check α) : Check α := do
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let handle ← DefinitionReport.digest voter
  require (credential.size ≤ headerLimit) "limits.exceeded"
  let packet ← AdmissionWire.read evidence
  let verified ← AdmissionReport.verify .test pin code packet
  run (← AuthenticatedDraft.authorize verified handle credential)

@[export safevote_lean_draft_present_v1]
def present (definition election voter credential evidence : Bytes) : Bytes :=
  match withAuthorization definition election voter credential evidence DraftPresentation.render with
  | .ok output => output
  | .error e => refusal e

@[export safevote_lean_draft_refresh_v1]
def refresh (definition election voter credential evidence nextEvidence : Bytes) : Bytes :=
  match withAuthorization definition election voter credential evidence
      (fun old => DraftRefresh.refresh old nextEvidence) with
  | .ok output => output
  | .error e => refusal e

@[export safevote_lean_draft_reissue_v1]
def checkReissue (definition election voter credential evidence nextEvidence replacement : Bytes) : Bytes :=
  match withAuthorization definition election voter credential evidence
      (fun old => DraftRefresh.checkReissue old nextEvidence replacement) with
  | .ok output => output
  | .error e => refusal e

private def start (interactive : Bool) (definition election voter credential seed choices evidence : Bytes) :
    Check (BaseIO (Check DraftSession.Review)) := do
  require (choices.size ≤ ChoiceWire.maxBytes) "limits.exceeded"
  if hs : seed.size = 32 then
    let request ← if interactive then some <$> DraftSelection.read choices else pure none
    withAuthorization definition election voter credential evidence fun auth => do
      let wire ← match request with
        | some r => DraftSelection.packet auth r
        | none => pure choices
      return DraftChoices.beginReview auth ⟨seed, hs⟩ wire
  else throw "invalid-arguments"

private def review (interactive : Bool) (definition election voter credential seed choices evidence : Bytes) :
    BaseIO (Bytes × Option DraftSession.Token) := do
  match start interactive definition election voter credential seed choices evidence with
  | .error e => return (refusal e, none)
  | .ok action =>
    match ← action with
    | .error e => return (refusal e, none)
    | .ok r => return ("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput, some r.token)

@[export safevote_lean_draft_begin_v1]
def beginReview (definition election voter credential seed choices evidence : Bytes) :=
  review false definition election voter credential seed choices evidence

@[export safevote_lean_draft_select_v1]
def select (definition election voter credential seed choices evidence : Bytes) :=
  review true definition election voter credential seed choices evidence

@[export safevote_lean_draft_finish_v1]
def finish (token : DraftSession.Token) (definition election evidence signature : Bytes) :
    BaseIO Bytes := do
  match ← DraftSession.finishFrom token definition election evidence signature with
  | .error e => return refusal e
  | .ok d => return submission d

@[export safevote_lean_draft_cancel_v1]
def cancel (token : DraftSession.Token) : BaseIO Bytes := do
  match ← DraftSession.cancel token with
  | .error e => return refusal e
  | .ok () => return "cancelled".toUTF8

end SafeVote.Format2.PrivateDraft
