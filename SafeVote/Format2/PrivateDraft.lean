import SafeVote.Format2.ChoiceComplete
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

@[export safevote_lean_draft_challenge_v1]
def challenge (token : DraftSession.Token) (statement tracker : Bytes) : BaseIO Bytes := do
  match ← DraftSession.challenge token statement tracker with
  | .error e => return refusal e
  | .ok true => return "matched".toUTF8
  | .ok false => return "draft-mismatch".toUTF8

@[export safevote_lean_draft_cancel_v1]
def cancel (token : DraftSession.Token) : BaseIO Bytes := do
  match ← DraftSession.cancel token with
  | .error e => return refusal e
  | .ok () => return "cancelled".toUTF8

/-! ## The interactive review action -/

section
variable {definition election voter credential seed choices evidence : Bytes}

/-- A malformed interactive envelope stops the private entry point before
    authorization, regardless of the supplied pins, credential or evidence. -/
private theorem start_malformed {reason : String}
    (small : choices.size ≤ ChoiceWire.maxBytes) (hs : seed.size = 32)
    (bad : DraftSelection.read choices = .error reason) :
    start true definition election voter credential seed choices evidence = .error reason := by
  unfold start
  have fits : require (decide (choices.size ≤ ChoiceWire.maxBytes)) "limits.exceeded" = .ok () :=
    Profile.Checked.require_ok.mpr (decide_eq_true small)
  rewrite [fits, dite_eq_left hs, ite_eq_left (Eq.refl true), bad]
  rfl

/-- Successful interactive decoding and authorization schedule exactly
    the same private action as the verified, canonical choice packet.
    The result here is the action, not a claim that preparation succeeds. -/
private theorem start_selected {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false}
    {auth : AuthenticatedDraft.Authorized v handle credential}
    {request : DraftSelection.Request} {wire : Bytes}
    (small : choices.size ≤ ChoiceWire.maxBytes) (hs : seed.size = 32)
    (parsed : DraftSelection.read choices = .ok request)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (named : DefinitionReport.digest voter = .ok handle)
    (bounded : credential.size ≤ headerLimit)
    (decoded : AdmissionWire.read evidence = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (authorized : AuthenticatedDraft.authorize v handle credential = .ok auth)
    (packed : DraftSelection.packet auth request = .ok wire) :
    start true definition election voter credential seed choices evidence =
      .ok (DraftChoices.beginReview auth ⟨seed, hs⟩ wire) := by
  unfold start
  refine Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr (decide_eq_true small), ?_⟩
  rewrite [dite_eq_left hs, ite_eq_left (Eq.refl true), parsed]
  refine Profile.Checked.bind_ok.mpr ⟨some request, rfl, ?_⟩
  unfold withAuthorization
  refine Profile.Checked.bind_ok.mpr ⟨pin, pinned, ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨code, coded, ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨handle, named, ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨(), Profile.Checked.require_ok.mpr (decide_eq_true bounded), ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨x, decoded, ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨v, verified, ?_⟩
  refine Profile.Checked.bind_ok.mpr ⟨auth, authorized, ?_⟩
  exact Profile.Checked.bind_ok.mpr ⟨wire, packed, rfl⟩

end

/-! ## Exact bytes and session handles returned to native and Wasm callers -/

private theorem run_bind {α β : Type} (x : BaseIO α) (f : α → BaseIO β) (w : Void IO.RealWorld) :
    (x >>= f) w = f (x w).val (x w).state := rfl

section
variable {w : Void IO.RealWorld} {definition election voter credential seed choices evidence : Bytes}
    {action : BaseIO (Check DraftSession.Review)} {e : String}

private theorem select_refused
    (failed : start true definition election voter credential seed choices evidence = .error e) :
    select definition election voter credential seed choices evidence w =
      ⟨(refusal e, none), w⟩ := by
  unfold select review
  rewrite [failed]
  rfl

private theorem select_action
    (started : start true definition election voter credential seed choices evidence = .ok action) :
    select definition election voter credential seed choices evidence w =
      ⟨(match (action w).val with
        | .error reason => (refusal reason, none)
        | .ok r => ("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput, some r.token)),
        (action w).state⟩ := by
  unfold select review
  rewrite [started]
  dsimp only
  rw [run_bind]
  cases (action w).val <;> rfl

theorem finish_response (token : DraftSession.Token) (definition election evidence signature : Bytes)
    (w : Void IO.RealWorld) :
    let result := DraftSession.finishFrom token definition election evidence signature w
    finish token definition election evidence signature w =
      ⟨(match result.val with
        | .error reason => refusal reason
        | .ok c => submission c), result.state⟩ := by
  dsimp only
  unfold finish
  rw [run_bind]
  cases (DraftSession.finishFrom token definition election evidence signature w).val <;> rfl

end

section
variable {definition election voter credential seed choices evidence : Bytes}

/-- A rejected interactive envelope yields the exact refusal bytes,
    no token and no state change. No check on later inputs is required. -/
theorem select_malformed {reason : String}
    (small : choices.size ≤ ChoiceWire.maxBytes) (hs : seed.size = 32)
    (bad : DraftSelection.read choices = .error reason) (w : Void IO.RealWorld) :
    select definition election voter credential seed choices evidence w =
      ⟨(("refuse " ++ reason).toUTF8, none), w⟩ := by
  exact select_refused (start_malformed small hs bad)

variable {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false}
    {auth : AuthenticatedDraft.Authorized v handle credential}
    {request : DraftSelection.Request} {wire : Bytes}

/-- Interactive review returns the exact tracker, signing bytes and token
    of the stored review. The caller supplies all private randomness. -/
theorem select_stores
    (small : choices.size ≤ ChoiceWire.maxBytes) (hs : seed.size = 32)
    (parsed : DraftSelection.read choices = .ok request)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (named : DefinitionReport.digest voter = .ok handle)
    (bounded : credential.size ≤ headerLimit)
    (decoded : AdmissionWire.read evidence = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (authorized : AuthenticatedDraft.authorize v handle credential = .ok auth)
    (packed : DraftSelection.packet auth request = .ok wire)
    {m : DraftChoices.Mapped auth wire}
    (resolved : DraftChoices.resolve auth wire = .ok m)
    (ready : DraftBallot.allowed auth.snapshot Audit.work = .ok ())
    (safe : ∀ shape ∈ auth.snapshot.style.contests,
      ContestRandomness.SafeDraws ⟨⟨seed, hs⟩, auth.snapshot.binding.digest, shape.id⟩ shape)
    (w : Void IO.RealWorld) :
    ∃ d r w', AuthenticatedDraft.prepare auth ⟨seed, hs⟩ m.marks = .ok d ∧
      DraftSession.StoredReview auth d w w' r ∧
      select definition election voter credential seed choices evidence w =
        ⟨("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput, some r.token), w'⟩ := by
  have action := start_selected small hs parsed pinned coded named bounded decoded
    verified authorized packed
  obtain ⟨d, made⟩ := m.prepare_exists ⟨seed, hs⟩ ready safe
  obtain ⟨r, ok, stored⟩ := DraftSession.begin_stores made w
  refine ⟨d, r, _, made, stored, ?_⟩
  rewrite [select_action action, DraftChoices.beginReview_resolved _ resolved, ok]
  rfl

end

/-- Every refusal from the scheduled canonical review is returned as the
    same reason with no handle and an unchanged state. -/
theorem select_review_refused {definition election voter credential seed choices evidence : Bytes}
    {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false}
    {auth : AuthenticatedDraft.Authorized v handle credential}
    {request : DraftSelection.Request} {wire : Bytes} {reason : String}
    (small : choices.size ≤ ChoiceWire.maxBytes) (hs : seed.size = 32)
    (parsed : DraftSelection.read choices = .ok request)
    (pinned : DefinitionReport.digest definition = .ok pin)
    (coded : DefinitionReport.digest election = .ok code)
    (named : DefinitionReport.digest voter = .ok handle)
    (bounded : credential.size ≤ headerLimit)
    (decoded : AdmissionWire.read evidence = .ok x)
    (verified : AdmissionReport.verify .test pin code x = .ok v)
    (authorized : AuthenticatedDraft.authorize v handle credential = .ok auth)
    (packed : DraftSelection.packet auth request = .ok wire) (w : Void IO.RealWorld)
    (failed : (DraftChoices.beginReview auth ⟨seed, hs⟩ wire w).val = .error reason) :
    select definition election voter credential seed choices evidence w =
      ⟨(("refuse " ++ reason).toUTF8, none), w⟩ := by
  have action := start_selected small hs parsed pinned coded named bounded decoded
    verified authorized packed
  rewrite [select_action action, DraftChoices.beginReview_error _ _ failed]
  rfl

/-! ## First refusal of an interactive request

`Check` has one failure channel. The predicate below states the order in
which a refusal wins, even when several later fields are invalid. It
does not depend on the existence of a valid report or a review token. -/

namespace Selection
abbrev Output := ST.Out IO.RealWorld (Bytes × Option DraftSession.Token)

def Refused (w : Void IO.RealWorld) (out : Output) (e : String) : Prop :=
  out = ⟨(("refuse " ++ e).toUTF8, none), w⟩

def Step {α : Type} (w : Void IO.RealWorld) (out : Output) (result : Check α)
    (next : α → Prop) : Prop :=
  match result with
  | .error e => Refused w out e
  | .ok a => next a

/-- No token and no state change on any rejection. A successful result
    contains the exact tracker and signing bytes of the allocated review. -/
def Outcome (definition election voter credential seed choices evidence : Bytes)
    (w : Void IO.RealWorld) (out : Output) : Prop :=
  if choices.size ≤ ChoiceWire.maxBytes then
    if hs : seed.size = 32 then
      Step w out (DraftSelection.read choices) fun request =>
      Step w out (DefinitionReport.digest definition) fun pin =>
      Step w out (DefinitionReport.digest election) fun code =>
      Step w out (DefinitionReport.digest voter) fun handle =>
      if credential.size ≤ headerLimit then
        Step w out (AdmissionWire.read evidence) fun packet =>
        Step w out (AdmissionReport.verify .test pin code packet) fun v =>
        Step w out (AuthenticatedDraft.authorize v handle credential) fun auth =>
        Step w out (DraftPresentation.render auth) fun current =>
        if request.view = Hash.Sha256.Hex.encode (sha current) then
          Step w out (DraftSelection.encode auth.style auth.snapshot.binding.amendment request.rows) fun wire =>
          Step w out (DraftChoices.resolve auth wire) fun m =>
          Step w out (AuthenticatedDraft.prepare auth ⟨seed, hs⟩ m.marks) fun d =>
          ∃ r w', DraftSession.StoredReview auth d w w' r ∧
            out = ⟨("SVP1".toUTF8 ++ r.tracker.val ++ r.signingInput, some r.token), w'⟩
        else Refused w out "ballot.state"
      else Refused w out "limits.exceeded"
    else Refused w out "invalid-arguments"
  else Refused w out "limits.exceeded"

end Selection
open Selection

private theorem checked_step {α : Type} {w : Void IO.RealWorld} {out : Output}
    {result : Check α} {next : α → Prop}
    (reject : ∀ e, result = .error e → Refused w out e)
    (pass : ∀ a, result = .ok a → next a) : Step w out result next := by
  cases h : result with
  | error e => exact reject e h
  | ok a => exact pass a h

theorem select_order (definition election voter credential seed choices evidence : Bytes)
    (w : Void IO.RealWorld) :
    Outcome definition election voter credential seed choices evidence w
      (select definition election voter credential seed choices evidence w) := by
  unfold Outcome
  split
  case isFalse large =>
    apply select_refused
    unfold start
    have size : require (decide (choices.size ≤ ChoiceWire.maxBytes)) "limits.exceeded" =
        .error "limits.exceeded" := by simp [require, large]
    rewrite [size]
    rfl
  rename_i small
  have fits : require (decide (choices.size ≤ ChoiceWire.maxBytes)) "limits.exceeded" = .ok () :=
    Profile.Checked.require_ok.mpr (decide_eq_true small)
  split
  case isFalse bad =>
    apply select_refused
    unfold start
    rewrite [fits, dite_eq_right bad]
    rfl
  rename_i hs
  refine checked_step (fun e bad => select_malformed small hs bad w) ?_
  intro request parsed
  have stop : ∀ {e : String}, withAuthorization definition election voter credential evidence
      (fun auth => do
        let wire ← DraftSelection.packet auth request
        return DraftChoices.beginReview auth ⟨seed, hs⟩ wire) = .error e →
      Refused w (select definition election voter credential seed choices evidence w) e := by
    intro e failed
    apply select_refused
    unfold start
    rewrite [fits, dite_eq_left hs, ite_eq_left (Eq.refl true), parsed]
    exact failed
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, bad, Bind.bind, Except.bind]
  intro pin pinned
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, bad, Bind.bind, Except.bind]
  intro code coded
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, bad, Bind.bind, Except.bind]
  intro handle named
  split
  case isFalse large =>
    apply stop
    simp only [withAuthorization, pinned, coded, named, require, large, decide_false,
      Bool.false_eq_true, ite_false, Bind.bind, Except.bind]
  rename_i bounded
  have cred : require (decide (credential.size ≤ headerLimit)) "limits.exceeded" = .ok () :=
    Profile.Checked.require_ok.mpr (decide_eq_true bounded)
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, named, cred, bad, Bind.bind, Except.bind]
  intro packet decoded
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, named, cred, decoded, bad, Bind.bind, Except.bind]
  intro v verified
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, named, cred, decoded, verified, bad, Bind.bind,
      Except.bind]
  intro auth authorized
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, named, cred, decoded, verified, authorized,
      DraftSelection.packet, bad, Bind.bind, Except.bind]
  intro current rendered
  split
  case isFalse stale =>
    apply stop
    simp only [withAuthorization, pinned, coded, named, bounded, decide_true, ite_true, decoded,
      verified, authorized, DraftSelection.packet, rendered, require, beq_iff_eq, stale, ite_false,
      Bind.bind, Except.bind]
  rename_i fresh
  have view : require (request.view == Hash.Sha256.Hex.encode (sha current)) "ballot.state" = .ok () :=
    Profile.Checked.require_ok.mpr (beq_iff_eq.mpr fresh)
  refine checked_step ?_ ?_
  · intro e bad
    apply stop
    simp only [withAuthorization, pinned, coded, named, cred, decoded, verified, authorized,
      DraftSelection.packet, rendered, view, bad, Bind.bind, Except.bind]
  intro wire encoded
  have packed : DraftSelection.packet auth request = .ok wire := by
    unfold DraftSelection.packet
    exact Profile.Checked.bind_ok.mpr ⟨current, rendered, Profile.Checked.bind_ok.mpr ⟨(), view, encoded⟩⟩
  have action := start_selected small hs parsed pinned coded named bounded decoded verified authorized packed
  refine checked_step ?_ ?_
  · intro e bad
    rewrite [Refused, select_action action, DraftChoices.beginReview_refused _ bad]
    rfl
  intro m resolved
  cases made : AuthenticatedDraft.prepare auth ⟨seed, hs⟩ m.marks with
  | error e =>
    change Refused _ _ _
    rewrite [Refused, select_action action, DraftChoices.beginReview_resolved _ resolved,
      DraftSession.begin_refused made]
    rfl
  | ok d =>
    obtain ⟨r, ok, stored⟩ := DraftSession.begin_stores made w
    refine ⟨r, _, stored, ?_⟩
    rewrite [select_action action, DraftChoices.beginReview_resolved _ resolved, ok]
    rfl
end SafeVote.Format2.PrivateDraft
