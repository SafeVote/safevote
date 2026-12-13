import SafeVote.Channels
import SafeVote.Format2.WriteInChunks
import SafeVote.Format2.PresetBinding
import SafeVote.Format2.WebAuthnPolicy
import SafeVote.Profile.Checked

/-! # A bounded first profile of chapter 4

English, flat units, unaffiliated candidates and measures, ordinary marks,
sum tally, with an opt-in reader for integer open-path marks. Display order never determines encryption order. The containing
definition reader supplies the authority block and checks the raw digest. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

structure Caps where
  contests : Nat
  options : Nat
  columns : Nat
  roll : Nat
  writeInBytes : Nat
  derivations : Nat
  openBinary : Bool := false

/-- Apply the same binary style budget in the definition reader and ballot checks. -/
def profileCaps : Caps :=
  ⟨256, 1024, ContestRandomness.profileBudget.maxColumns.toNat, 4294967295, 0,
    ContestRandomness.profileBudget.maxDerivations.toNat, false⟩

/-- Reuse the encrypted ordinary-mark profile for bounded integer shuffle
    rehearsals. Public clients select the default sum-only reader. -/
def openPreviewCaps : Caps :=
  { profileCaps with openBinary := true, writeInBytes := BallotPart.maxBytes / 1024 * 2 }

/-- Ordinary marks fit the signed option budget. The open rehearsal also counts slot marks. -/
def Caps.markLimit (caps : Caps) : Nat := if caps.openBinary then caps.columns else caps.options

inductive Mode where
  | test | live | testCheck
  | testPreset (preset : PolicyPreset.Template)
  | testChannels (order : List Reconcile.Channel)

def Mode.presetBody : Mode → Option Bytes
  | .testPreset p => some p.raw
  | _ => none

def Mode.label : Mode → String
  | .test | .testCheck | .testPreset _ | .testChannels _ => "test"
  | .live => "live"

inductive Acceptance where
  | auto | reviewed
  deriving DecidableEq

def Acceptance.label : Acceptance → String
  | .auto => "auto"
  | .reviewed => "reviewed"

/-- Local resource bounds for the opt-in integer second-device reader (§11.2).
    The wire format carries each election's own window and fetch allowance. -/
structure CheckTerms where
  window : Nat
  fetches : Nat
  windowBound : 1 ≤ window ∧ window ≤ 86400
  fetchBound : 1 ≤ fetches ∧ fetches ≤ 64

structure Policy where
  replacement : Admission.Policy
  acceptance : Acceptance
  minimumGroupSize : Nat
  allowed : List Token
  limits : Caps
  rules : List Value
  secondDevice : Option CheckTerms := none
  openWriteIns : Bool := false
  registeredWriteIns : Bool := false

/-- Read the second-device limits accepted from this election's signed policy. -/
def checkLimits (policy : Policy) : Check (Nat × Nat) :=
  match policy.secondDevice with
  | some t => pure (t.window, t.fetches)
  | none => throw "class.unsupported"

private def readCheckTerms (mode : Mode) (methods : List Value) (w f : UInt64) :
    Check (Option CheckTerms) :=
  match mode, methods with
  | _, [.text "draft-check"] =>
    if w == 0 && f == 0 then pure none else throw "class.unsupported"
  | .testCheck, [.text "second-device"]
  | .testCheck, [.text "second-device", .text "draft-check"]
  | .testCheck, [.text "draft-check", .text "second-device"] => do
    if positive : 1 ≤ w.toNat ∧ 1 ≤ f.toNat then
      if bounded : w.toNat ≤ 86400 ∧ f.toNat ≤ 64 then
        return some ⟨w.toNat, f.toNat, ⟨positive.1, bounded.1⟩, ⟨positive.2, bounded.2⟩⟩
      else throw "limits.exceeded"
    else throw "definition.invalid"
  | _, _ => throw "class.unsupported"

def token (v : Value) : Check Token :=
  (Codec.token.dec v).mapError (fun e => e.code)

/-- A checked definition token reproduces the original CBOR text exactly. -/
theorem token_value {v : Value} {t : Token} (ok : token v = .ok t) :
    v = .text t.val := by
  unfold token at ok
  cases dec : Codec.token.dec v with
  | error => rw [dec] at ok; cases ok
  | ok t' =>
    rw [dec] at ok
    cases ok
    exact (Codec.token.enc_dec _ _ dec).symm

private def clean (s : String) : Bool :=
  !s.isEmpty && s.all fun c => c.toNat ≥ 32 && !(127 ≤ c.toNat && c.toNat ≤ 159)

private def name : Value → Check String
  | .array [.array [.text "en", .text s]] => do
    require (clean s) "definition.invalid"
    return s
  | _ => throw "class.unsupported"

def external : Value → Check Unit
  | .array ids => do
    for v in ids do
      let .array [.text kind, .text value] := v | throw "encoding.shape"
      require (["fips", "ocd-id", "state-level", "local-level", "national-level",
        "other"].contains kind && clean value) "definition.invalid"
  | _ => throw "encoding.shape"

def metadata : Value → Check (UInt64 × UInt64 × String)
  | .array [id, title, .text kind, .text date, .uint start, .uint stop, ext] => do
    let _ ← token id
    let label ← name title
    external ext
    require (clean kind && clean date && start < stop) "definition.invalid"
    return (start, stop, label)
  | _ => throw "encoding.shape"

def rule (key : String) (args : List Value) : Value := .array (.text key :: args)

def hasPlatform (kinds : List Value) : Bool :=
  kinds.any fun | .text "webauthn-es256" => true | _ => false

private def hybrid (k : Token) : Bool := ["voter-hybrid","voter-hybrid-prf"].contains k.val

/-- Each signed version must reproduce the independently supplied order.
    The ordinary profile retains its empty declaration. -/
def channelOrder (order : List Reconcile.Channel) : Value :=
  .array (order.map fun c => .text c.label)

def checkOrder (mode : Mode) (declared : Value) : Check Unit :=
  match mode with
  | .testChannels order =>
    require (Reconcile.completeOrder order &&
      Cbor.encode declared == Cbor.encode (channelOrder order)) "definition.invalid"
  | _ => match declared with
    | .array [] => pure ()
    | _ => throw "class.unsupported"

private def readPreset (mode : Mode) (settings ref : Value) : Check Value := do
  match mode with
  | .testPreset t =>
    let .array proposed := settings | throw "definition.preset"
    let _ ← t.compare proposed
    return ref
  | _ =>
    let .array [] := ref | throw "class.unsupported"
    return .array []

private structure WriteModes where
  openText : Bool := false
  registered : Bool := false
  counter : Bool := false

private def readWriteModes (suite : Nonce.Suite) (caps : Caps) (values : List Value) : Check WriteModes := do
  let mut modes : WriteModes := {}
  for value in values do
    match value with
    | .text "registered" =>
      require (!modes.registered) "definition.invalid"
      modes := {modes with registered := true}
    | .text "open" =>
      require (caps.openBinary || suite == .p384) "class.unsupported"
      require (!modes.openText) "definition.invalid"
      modes := {modes with openText := true}
    | .text "counter" =>
      require (suite == .p384) "class.unsupported"
      require (!modes.counter) "definition.invalid"
      modes := {modes with counter := true}
    | _ => throw "class.unsupported"
  return modes

def policy (caps : Caps) (stop : UInt64) (value : Value) (allowPlatform := false)
    (mode := Mode.test) (suite := Nonce.Suite.int4096) : Check Policy :=
  match value with
  | .array [.text replace, precedence, .text accept, cureDeadline, .array methods,
      .array [.uint window, .uint fetches], .uint mismatch, .array writeModes, .array kinds, .uint minimum,
      .array [.uint pub, .uint archive],
      .array [.uint contests, .uint opts, .uint cols, .uint roll, .uint text], ref] => do
    let preset ← readPreset mode value ref
    checkOrder mode precedence
    let modes ← readWriteModes suite caps writeModes
    let _ ← ((Codec.option Codec.uint64).dec cureDeadline).mapError (fun _ => "class.unsupported")
    let terms ← readCheckTerms mode methods window fetches
    let replacement ← match replace with
      | "last-counts" => pure Admission.Policy.lastCounts
      | "none" => pure Admission.Policy.single
      | "reissue" => pure Admission.Policy.reissue
      | _ => throw "definition.invalid"
    let acceptance ← match accept with
      | "auto" => pure Acceptance.auto
      | "reviewed" => pure Acceptance.reviewed
      | _ => throw "definition.invalid"
    require (stop ≤ pub && pub ≤ archive) "definition.invalid"
    let platform := hasPlatform kinds
    require (!kinds.isEmpty && kinds.length ≤ (if platform then 3 else 2)) "definition.invalid"
    let allowed ← kinds.mapM token
    require (allowed.any hybrid && allowed.all fun k =>
      hybrid k || (allowPlatform && k.val == "webauthn-es256"))
      "definition.registry"
    require allowed.Nodup "definition.invalid"
    require (contests.toNat ≤ caps.contests && opts.toNat ≤ caps.options &&
      cols.toNat ≤ caps.columns && roll.toNat ≤ caps.roll && text.toNat ≤ caps.writeInBytes)
      "limits.exceeded"
    let limits := [Value.uint contests, .uint opts, .uint cols, .uint roll, .uint text]
    return ⟨replacement, acceptance, minimum.toNat, allowed,
      ⟨contests.toNat, opts.toNat, cols.toNat, roll.toNat, text.toNat, caps.derivations, caps.openBinary⟩,
      [rule "credential-types" [.array kinds], rule "replacement" [.text replace],
       rule "precedence" [precedence], rule "acceptance" [.text acceptance.label],
       rule "cure-deadline" [cureDeadline], rule "cast-as-intended" [.array methods],
       rule "check" [.array [.uint window, .uint fetches]], rule "mismatch-threshold" [.uint mismatch],
       rule "write-in-modes" [.array writeModes], rule "minimum-group-size" [.uint minimum],
       rule "retention" [.array [.uint pub, .uint archive]], rule "limits" [.array limits],
       rule "preset" [preset]], terms, modes.openText, modes.registered⟩
  | _ => throw "class.unsupported"

private theorem compared_policy {t : PolicyPreset.Template} {xs r}
    (ok : t.compare xs = .ok r) :
    xs[12]? = some (.array [.bytes t.pin.val]) ∧
      PolicyPreset.fixed t.baseline xs t.openFields = true := by
  unfold PolicyPreset.Template.compare at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · rename_i target ref
    split at ok
    · rename_i same
      split at ok
      · exact ⟨by rw [ref, same], by assumption⟩
      · cases ok
    · cases ok
  · cases ok

/-- A policy accepted in the pinned profile carries the caller's exact digest
    and agrees with every fixed field of that template. -/
theorem policy_preset {caps stop settings allowPlatform p t}
    (ok : policy caps stop settings allowPlatform (.testPreset t) = .ok p) :
    ∃ xs, settings = .array xs ∧ xs[12]? = some (.array [.bytes t.pin.val]) ∧
      PolicyPreset.fixed t.baseline xs t.openFields = true := by
  unfold policy at ok
  split at ok
  · obtain ⟨_, bound, _⟩ := Profile.Checked.bind_ok.mp ok
    simp only [readPreset] at bound
    obtain ⟨_, compared, _⟩ := Profile.Checked.bind_ok.mp bound
    exact ⟨_, rfl, compared_policy compared⟩
  · cases ok

abbrev Ids := Std.TreeSet String

def uniqueIds (ids : List Token) : Check Ids := do
  let mut seen : Ids := {}
  for id in ids do
    require (!seen.contains id.val) "definition.invalid"
    seen := seen.insert id.val
  return seen

def entity : Value → Check Token
  | .array [id, .text kind, title, .array [], ext] => do
    require (clean kind) "definition.invalid"
    let _ ← name title
    external ext
    token id
  | .array [id, title, .array [], ext] => do
    let _ ← name title
    external ext
    token id
  | _ => throw "class.unsupported"

def entities (width : Nat) (vs : List Value) : Check (List Token × Ids) := do
  for v in vs do
    let .array fields := v | throw "encoding.shape"
    require (fields.length == width) "encoding.shape"
  let ids ← vs.mapM entity
  return (ids, ← uniqueIds ids)

structure OptionLabel where
  id : Token
  title : String
  kind : String
  candidate : Option Token

inductive TallyPath where
  | sum
  | openRows (group : Token)
  deriving DecidableEq

private def tallyPath (caps : Caps) : String → Value → Value → Check TallyPath
  | "sum", .array [], .array [] => pure .sum
  | "open", .array [group], .array [.text algorithm] => do
    -- A reserved or unknown algorithm is invalid even on a sum-only reader.
    require (algorithm == "tw-rows") "definition.registry"
    require caps.openBinary "class.unsupported"
    return .openRows (← token group)
  | _, _, _ => throw "class.unsupported"

structure Contest where
  shape : ContestShape
  labels : List OptionLabel
  title : String
  kind : String
  variation : String
  options : Ids
  summary : Value
  tally : TallyPath := .sum
  writeIns : Option WriteInChunks.Layout := none

/-- The mix group declared by this contest in the pinned definition. -/
def Contest.mixGroup? (c : Contest) : Option Token :=
  match c.tally with
  | .sum => none
  | .openRows group => some group

/-- A sum-only result can cover the election only when every signed contest uses sum. -/
def sumOnly (contests : List Contest) : Bool := contests.all fun c => c.mixGroup?.isNone

def requireSumOnly (contests : List Contest) : Check (PLift (sumOnly contests = true)) :=
  if supported : sumOnly contests = true then pure ⟨supported⟩ else throw "class.unsupported"

def Contest.canonical (c : Contest) := c.labels.map OptionLabel.id

/-- Signed contest policy for filed candidates whose names are ordinary option columns. -/
def registeredDeclaration : Value → Bool
  | .array [.array [.uint 0, .text "registered", .uint 0]] => true
  | _ => false

private def optionLabel (kind : String) (candidates : Ids) (registered : Bool) : Value → Check OptionLabel
  | .array [id, .text option, .array refs, .array [], title, ext] => do
    let label ← name title
    external ext
    let candidate ← match option, refs with
    | "candidate", [ref] | "write-in", [ref] => do
      let candidate ← token ref
      require (kind == "candidate" && candidates.contains candidate.val &&
        (option != "write-in" || registered)) "definition.invalid"
      pure (some candidate)
    | "write-in", _ => throw "definition.invalid"
    | "choice", [] => do
      require (kind == "measure") "definition.invalid"
      pure none
    | "blank", [] => pure none
    | _, _ => throw "class.unsupported"
    return ⟨← token id, label, option, candidate⟩
  | _ => throw "class.unsupported"

/-- Parse the signed optional [slots, mode, maxBytes] descriptor of a binary contest. -/
def readOpenText (caps : Caps) (allowText : Bool) (options : Nat) (path : String)
    (value : Value) (allowRegistered := false) : Check (Option WriteInChunks.Layout) :=
  match value with
  | .array [] => pure none
  | .array [.array [.uint slots, .text "registered", .uint size]] => do
    require (allowRegistered && slots == 0 && size == 0) "definition.invalid"
    return none
  | .array [.array [.uint slots, .text "open", .uint size]] => do
    require caps.openBinary "class.unsupported"
    require (allowText && path == "open" && slots > 0 && size > 0 &&
      size.toNat ≤ caps.writeInBytes) "definition.invalid"
    return some ⟨options, slots.toNat, size.toNat⟩
  | _ => throw "class.unsupported"

def contest (caps : Caps) (units candidates : Ids) (value : Value)
    (allowText := false) (allowRegistered := false) (suite := Nonce.Suite.int4096) : Check Contest :=
  match value with
  | .array [id, .text kind, title, district, .text variation, .uint votes, .uint seats,
      .uint 0, .uint 1, .array options, writeIns, .text cipher, .text tally,
      group, shuffle, .array [.text counting, .array []], .array [], ext] => do
    let key ← token id
    let label ← name title
    external ext
    let unit ← token district
    require (units.contains unit.val && !options.isEmpty && votes ≥ 1) "definition.invalid"
    require (cipher == "dl") "definition.registry"
    require ((kind == "candidate" && seats ≥ 1) || (kind == "measure" && seats == 0))
      "definition.invalid"
    require (["plurality", "n-of-m", "approval"].contains variation && counting == "plurality")
      "class.unsupported"
    let text ← readOpenText caps allowText options.length tally writeIns allowRegistered
    let markColumns := options.length + (text.map (·.slots)).getD 0
    let textColumns := (text.map (fun l => l.slots * l.width)).getD 0
    let shape : ContestShape := ⟨key, markColumns, 1, votes.toNat, false, textColumns⟩
    require (options.length ≤ caps.options && shape.columns ≤ caps.markLimit &&
      shape.columns ≤ caps.columns && (caps.openBinary || shape.textCiphertexts == 0) &&
      ContestRandomness.cost shape + shape.textCiphertexts ≤ caps.derivations &&
      ContestRandomness.payloadFloor suite shape + 1024 * textColumns ≤ BallotPart.maxBytes) "limits.exceeded"
    let labels ← options.mapM (optionLabel kind candidates (registeredDeclaration writeIns))
    let ids ← uniqueIds (labels.map OptionLabel.id)
    let path ← tallyPath caps tally group shuffle
    return ⟨shape, labels, label, kind, variation, ids, rule "contest" [id, .text variation, .uint votes,
      .uint seats, .uint 0, .uint 1, .text cipher, .text tally, group, shuffle,
      writeIns, .array [.text counting, .array []], .array []], path, text⟩
  | _ => throw "class.unsupported"

/-- A curve definition cannot declare a text embedding. Identify a reserved
    shuffle before classifying the registered open path as unsupported. -/
def curveContest (caps : Caps) (units candidates : Ids) (value : Value)
    (allowText allowRegistered : Bool) : Check Contest := do
  if let .array fields := value then
    if let some (Value.array [Value.array [_, Value.text mode, _]]) := fields[10]? then
      require (!(["open","counter"].contains mode)) "definition.registry"
      if mode == "registered" then
        let some (Value.text "candidate") := fields[1]? | throw "definition.invalid"
    if let some (Value.array [Value.text algorithm]) := fields[14]? then
      require (algorithm == "tw-rows") "definition.registry"
    if let some (Value.text "open") := fields[12]? then throw "class.unsupported"
  contest caps units candidates value allowText allowRegistered .p384

private theorem tallyPath_open {caps : Caps} {declared : String} {mix shuffle : Value} {group : Token}
    (ok : tallyPath caps declared mix shuffle = .ok (.openRows group)) :
    caps.openBinary = true ∧ declared = "open" ∧ mix = .array [.text group.val] ∧
      shuffle = .array [.text "tw-rows"] := by
  unfold tallyPath at ok
  split at ok
  · cases ok
  · obtain ⟨_,registered,ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_,enabled,ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨value,read,ok⟩ := Profile.Checked.bind_ok.mp ok
    cases Profile.Checked.pure_ok.mp ok
    exact ⟨Profile.Checked.require_ok.mp enabled,rfl,by rw [token_value read],
      by rw [eq_of_beq (Profile.Checked.require_ok.mp registered)]⟩
  · cases ok

/-- The route a consumer obtains with mixGroup? identifies the exact three
    signed contest fields. An enabled reader gets no group from its settings. -/
theorem contest_open_fields {caps units candidates} {v : Value} {c : Contest} {group : Token}
    {allowText allowRegistered : Bool}
    (parsed : contest caps units candidates v allowText allowRegistered = .ok c) (opened : c.mixGroup? = some group) :
    caps.openBinary = true ∧ ∃ fields, v = .array fields ∧
      fields[12]? = some (.text "open") ∧ fields[13]? = some (.array [.text group.val]) ∧
      fields[14]? = some (.array [.text "tw-rows"]) := by
  unfold contest at parsed
  split at parsed
  · iterate 12 obtain ⟨_,_,parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨path,routed,parsed⟩ := Profile.Checked.bind_ok.mp parsed
    cases Profile.Checked.pure_ok.mp parsed
    cases path with
    | sum => cases opened
    | openRows k =>
      obtain rfl := Option.some.inj opened
      obtain ⟨enabled,declared,mix,shuffle⟩ := tallyPath_open routed
      exact ⟨enabled,_,rfl,by simp [declared],by simp [mix],by simp [shuffle]⟩
  · cases parsed

structure Style where
  ballot : BallotStyle
  units : Ids
  display : Std.TreeMap String (List Token)
  order : List Token

def style (caps : Caps) (units : Ids) (contests : List Contest)
    (lookup : Std.TreeMap String Contest) : Value → Check Style
  | .array [id, .array districts, .array [], .array [.text "en"], .array content, ext] => do
    let key ← token id
    external ext
    require (!districts.isEmpty && !content.isEmpty) "definition.invalid"
    let refs ← districts.mapM token
    require (refs.all fun t => units.contains t.val) "definition.invalid"
    let coverage ← uniqueIds refs
    let mut display : Std.TreeMap String (List Token) := {}
    let mut order := []
    for entry in content do
      let .array [ref, .array options] := entry | throw "encoding.shape"
      let cid ← token ref
      let some c := lookup.get? cid.val | throw "definition.invalid"
      require (!display.contains cid.val && options.length == c.labels.length) "definition.invalid"
      let ids ← options.mapM token
      let _ ← uniqueIds ids
      require (ids.all fun t => c.options.contains t.val) "definition.invalid"
      order := cid :: order
      display := display.insert cid.val ids
    let ordered := (contests.filter fun c => display.contains c.shape.id.val).map Contest.shape
    require ((ordered.map ContestShape.columns).sum ≤ caps.columns &&
      (ordered.map (fun shape => ContestRandomness.cost shape + shape.textCiphertexts)).sum ≤ caps.derivations) "limits.exceeded"
    if h : (ordered.map ContestShape.id).Nodup then
      return ⟨⟨key, ordered, h⟩, coverage, display, order.reverse⟩
    else throw "definition.invalid"
  | _ => throw "class.unsupported"

end SafeVote.Format2.Definition
