import SafeVote.Format2.DefinitionAmendment
import SafeVote.Format2.DefinitionEffects
import SafeVote.Format2.DefinitionHistory
import SafeVote.Format2.DefinitionWire
import SafeVote.Format2.LogRow
import SafeVote.Format2.Ceremony
import SafeVote.Profile.Checked

/-! # A witnessed timeline of election rules

The locked definition and code are supplied independently. Every new
definition uses the same authority keys. The signed log, never the sender
of the amendment bodies, determines the order and ballot state numbers.
This is a rules audit, not a check of all the ballots or of a count. -/

namespace SafeVote.Format2.DefinitionTimeline
open Profile Cbor

def limits : Definition.Caps := Definition.profileCaps

structure Epoch (mode : Definition.Mode) where
  pin : Digest
  raw : Bytes
  checked : Definition.Checked limits mode pin raw
  number : UInt64
  previous : Option Digest
  versioned : Definition.version checked.value = .ok (number, previous)
  fields : DefinitionEffects.Fields
  projected : DefinitionEffects.fields checked.value = .ok fields

variable {mode : Definition.Mode}

def epoch (mode : Definition.Mode) (pin : Digest) (raw : Bytes) : Check { e : Epoch mode // e.raw = raw ∧ e.pin = pin } := do
  let d ← Definition.read limits mode pin raw
  match link : Definition.version d.value with
  | .error reason => throw reason
  | .ok (number, previous) =>
    match projected : DefinitionEffects.fields d.value with
    | .error reason => throw reason
    | .ok fields => return ⟨⟨pin,raw,d,number,previous,link,fields,projected⟩,rfl,rfl⟩

structure Link (a : Authorities.Block) (code : Digest) (old : Epoch mode) (n : Nat)
    (entry : LogEntry) (body raw : Bytes) where
  signed : DefinitionAmendment.Checked a 1 code entry body
  sequenceOK : signed.body.number.toNat = n + 1
  replaces : signed.body.previous = old.pin
  current : Epoch mode
  published : current.raw = raw
  pinned : current.pin = signed.body.definitionDigest
  successor : current.number.toNat = old.number.toNat + 1
  preceding : current.previous = some old.pin
  effects : DefinitionEffects.Checked old.fields current.fields signed.body.effects

def advance (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (old : Epoch mode) (n : Nat) (entry : LogEntry) (body raw : Bytes) :
    Check (Link a code old n entry body raw) := do
  let signed ← DefinitionAmendment.verifyWith a valid 1 code entry body
  if seqOK : signed.body.number.toNat = n + 1 ∧ signed.body.previous = old.pin then
    let ⟨next, published, pinned⟩ ← epoch mode signed.body.definitionDigest raw
    if chain : next.number.toNat = old.number.toNat + 1 ∧ next.previous = some old.pin then
      let effects ← DefinitionEffects.verify old.fields next.fields signed.body.effects
      return ⟨signed,seqOK.1,seqOK.2,next,published,pinned,
        chain.1,chain.2,effects.down⟩
  throw "amend.chain"

/-- The step binds the exact next bytes, two independent counters and
    the complete immutable projection to its predecessor. -/
theorem Link.bound {a code} {old : Epoch mode} {n entry body raw}
    (step : Link a code old n entry body raw) :
    sha raw = step.signed.body.definitionDigest.val ∧
    step.current.number.toNat = old.number.toNat + 1 ∧
    step.signed.body.number.toNat = n + 1 ∧
    step.current.fields.fixed = old.fields.fixed := by
  refine ⟨?_, step.successor, step.sequenceOK, step.effects.fixed.symm⟩
  exact (congrArg sha step.published.symm).trans (step.current.checked.pinned.trans
    (congrArg Subtype.val step.pinned))

structure Change where
  position : Nat
  version : UInt64
  state : Nat
  digest : Digest
  definition : Digest
  effects : DefinitionEffects.Effects
  before : Value
  after : Value
  rollLimit : Nat

structure View (mode : Definition.Mode) where
  current : Epoch mode
  ids : List Digest
  changes : List Change
  headers : List (Nat × LogEntry)
  successors : List (Epoch mode)

private def inspectHeader (entry : LogEntry) (n : Nat) : Check Unit := do
  let [.bytes handle, .bytes credential, .uint state, .uint rev] := entry.publicFields
    | throw "row.public"
  require (handle.size == 32 && credential.size == 32) "row.public"
  require (rev > 0) "ballot.revision"
  require (state.toNat == n) "ballot.state"

/-- In the whole-roll profile, projection and signature checks for roll
    replacements are separate from the ordered definition transitions. -/
private def inspectOther (withRoll throughCanvass : Bool) (entry : LogEntry) : Check Unit := do
  let t := entry.rowType.val
  if t == "lock" || ["ceremony-commit","ceremony-share","ceremony-final"].contains t then
    throw "lock.order"
  else if throughCanvass && (t == "close-row" || t == "decision") then
    -- Lifecycle.schedule and its caller authenticate decisions and both closes.
    pure ()
  else if ["close-row","count-row","open-row","ballots-row","mix-row","export-row"].contains t then
    throw "close.order"
  else if t == "roll-amend" then
    require withRoll "class.unsupported"
    require entry.critical "encoding.shape"
    require (entry.version == 1) "row.unknown-critical"
  else if t == "decision" then throw "class.unsupported"
  else if entry.critical then throw "row.unknown-critical"

/-- An entry outside the amendment interval is still subject to the
    ordinary entry/body binding checks before the close-order refusal. -/
private def amendmentPosition (closed : Bool) (code : Digest) (entry : LogEntry) (body : Bytes) :
    Check Unit := do
  if closed then
    let _ ← DefinitionAmendment.bind 1 code entry body
    throw "close.order"

private def isCanvassAt (e : LogEntry) (pos : Nat) : Bool :=
  e.rowType.val == "close-row" && e.critical && e.version == 1 && match e.publicFields with
    | [.text kind, .uint size, .bytes root] =>
      kind == "canvass" && size.toNat == pos && root.size == 32
    | _ => false

def scan (start : Epoch mode) (code : Digest) (first : Nat)
    (entries : List Bytes) (changes : List (Bytes × Bytes)) (withRoll : Bool := false)
    (throughCanvass : Bool := false) : Check (View mode) := do
  require (!throughCanvass || withRoll) "class.unsupported"
  let a := start.checked.election.authorities
  match valid : Authorities.validate a with
  | .error e => throw e
  | .ok () =>
    let mut current := start
    let mut ids := []
    let mut remaining := changes
    let mut report := []
    let mut headers := []
    let mut successors := []
    let mut canvassSeen := false
    for raw in entries, pos in [first:first + entries.length] do
      let entry ← LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw
      let t := entry.rowType.val
      if t == "definition-amend" then
        let (body, definition) :: rest := remaining | throw "row.missing"
        amendmentPosition (throughCanvass && canvassSeen) code entry body
        remaining := rest
        let step ← advance a valid code current ids.length entry body definition
        ids := ids ++ [entry.id]
        let state := ElectionContext.state code ids
        let next := step.current
        report := Change.mk pos next.number ids.length state next.pin step.signed.body.effects
          current.checked.value next.checked.value next.checked.election.policy.limits.roll :: report
        successors := next :: successors
        current := next
      else if t == "ballot-header" then
        require entry.critical "encoding.shape"
        require (entry.version == 1) "row.unknown-critical"
        inspectHeader entry ids.length
        headers := (pos,entry) :: headers
      else
        inspectOther withRoll throughCanvass entry
        -- A close fixes the legal log order. Its own signatures, claimed
        -- position, root and fingerprints are checked by Lifecycle.
        canvassSeen := canvassSeen || (throughCanvass && isCanvassAt entry pos)
    require remaining.isEmpty "invalid-wire"
    return ⟨current, ids, report.reverse, headers.reverse, successors.reverse⟩

/-- Ordered projection of the original bytes. A successful scan separately
    proves that every entry decoded, including those not projected here. -/
def amendmentIds (entries : List Bytes) : List Digest :=
  entries.filterMap fun raw =>
    match LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw with
    | .error _ => none
    | .ok e => if e.rowType.val = "definition-amend" then some e.id else none

/-- Record the specific transition computed by the scan. This equality
    lets two authenticated scans agree on each common amendment without
    inferring link equality from its digest. -/
structure ComputedLink (a : Authorities.Block) (code : Digest) (old : Epoch mode) (n : Nat)
    (entry : LogEntry) (body raw : Bytes) extends Link a code old n entry body raw where
  computed : ∃ valid, advance a valid code old n entry body raw = .ok toLink

/-- The full trace is erased. Each amendment consumes the next supplied
    pair and retains its signed transition under the original authorities.
    Header state counts preceding amendments, independently of the locked
    definition's own version. -/
inductive Trace (a : Authorities.Block) (code : Digest) :
    Nat → Epoch mode → List Digest → List Bytes → List (Bytes × Bytes) →
    Epoch mode → List Digest → List Change → List (Nat × LogEntry) → List (Epoch mode) → Prop where
  | done {pos current ids} : Trace a code pos current ids [] [] current ids [] [] []
  | amend {pos old ids raw rows body definition rest final out report headers successors entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (kind : entry.rowType.val = "definition-amend")
      (step : ComputedLink a code old ids.length entry body definition)
      (tail : Trace a code (pos + 1) step.current (ids ++ [entry.id]) rows rest
        final out report headers successors) :
      Trace a code pos old ids (raw :: rows) ((body,definition) :: rest) final out
        (Change.mk pos step.current.number (ids ++ [entry.id]).length
          (ElectionContext.state code (ids ++ [entry.id])) step.current.pin step.signed.body.effects
          old.checked.value step.current.checked.value step.current.checked.election.policy.limits.roll :: report) headers (step.current :: successors)
  | header {pos old ids raw rows rest final out report headers successors entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (kind : entry.rowType.val = "ballot-header")
      (critical : entry.critical = true) (version : entry.version = 1)
      (checked : inspectHeader entry ids.length = .ok ())
      (tail : Trace a code (pos + 1) old ids rows rest final out report headers successors) :
      Trace a code pos old ids (raw :: rows) rest final out report ((pos,entry) :: headers) successors
  | skip {pos old ids raw rows rest final out report headers successors entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw = .ok entry)
      (other : entry.rowType.val ≠ "definition-amend")
      (notHeader : entry.rowType.val ≠ "ballot-header")
      (tail : Trace a code (pos + 1) old ids rows rest final out report headers successors) :
      Trace a code pos old ids (raw :: rows) rest final out report headers successors

private abbrev LoopState (mode : Definition.Mode) :=
  Epoch mode × List Digest × List (Bytes × Bytes) × List Change ×
    List (Nat × LogEntry) × List (Epoch mode) × Bool × Std.Legacy.Range

variable {start : Epoch mode} {code : Digest} {first : Nat} {entries : List Bytes}
  {changes : List (Bytes × Bytes)} {view : View mode} {withRoll throughCanvass : Bool}

theorem scan_trace (ok : scan start code first entries changes withRoll throughCanvass = .ok view) :
    Trace start.checked.election.authorities code first start [] entries changes
      view.current view.ids view.changes view.headers view.successors := by
  unfold scan at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  · cases ok
  obtain ⟨out, loop, finish⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, empty, done⟩ := Profile.Checked.bind_ok.mp finish
  rw [← Profile.Checked.pure_ok.mp done]
  have last := Profile.Checked.forIn_ok (inv := fun rows (s : LoopState mode) =>
    let rg := s.2.2.2.2.2.2.2
    rg.stop - rg.start = rows.length ∧ rg.step = 1 ∧
    ∀ final ids report headers successors,
      Trace start.checked.election.authorities code rg.start s.1 s.2.1 rows s.2.2.1
        final ids report headers successors →
      Trace start.checked.election.authorities code first start [] entries changes final ids
        (s.2.2.2.1.reverse ++ report) (s.2.2.2.2.1.reverse ++ headers)
        (s.2.2.2.2.2.1.reverse ++ successors))
    (post := fun s => s.2.2.1.isEmpty = true →
      Trace start.checked.election.authorities code first start [] entries changes
        s.1 s.2.1 s.2.2.2.1.reverse s.2.2.2.2.1.reverse s.2.2.2.2.2.1.reverse)
    ?_ ?_ entries _ out ?_ loop
  · exact last (Profile.Checked.require_ok.mp empty)
  · intro raw rows s result inv step
    obtain ⟨current, ids, remaining, report, headers, successors, canvassSeen, rg⟩ := s
    obtain ⟨length, stride, ih⟩ := inv
    dsimp only [List.length_cons] at length stride ih step
    have next : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
      ite_eq_left (by omega)
    rw [next] at step
    dsimp only at step
    obtain ⟨entry, row, step⟩ := Profile.Checked.bind_ok.mp step
    have decoded := (LogEntry.decodeRow_ok row).1
    have len : rg.stop - (rg.start + rg.step) = rows.length := by omega
    split at step
    next amend =>
      split at step
      next body definition rest =>
        obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
        obtain ⟨link, advanced, step⟩ := Profile.Checked.bind_ok.mp step
        rw [← Profile.Checked.pure_ok.mp step]
        refine ⟨len, stride, ?_⟩
        intro final out cs hs es tail
        dsimp only at tail
        rw [stride] at tail
        simpa only [List.reverse_cons, List.append_assoc, List.singleton_append] using
          ih _ _ _ _ _ (.amend decoded (eq_of_beq amend) ⟨link, ⟨_, advanced⟩⟩ tail)
      next => cases step
    next other =>
      split at step
      next header =>
        obtain ⟨_, critical, step⟩ := Profile.Checked.bind_ok.mp step
        obtain ⟨_, version, step⟩ := Profile.Checked.bind_ok.mp step
        obtain ⟨u, checked, step⟩ := Profile.Checked.bind_ok.mp step
        cases u
        rw [← Profile.Checked.pure_ok.mp step]
        refine ⟨len, stride, ?_⟩
        intro final out cs hs es tail
        dsimp only at tail
        rw [stride] at tail
        simpa only [List.reverse_cons, List.append_assoc, List.singleton_append] using
          ih _ _ _ _ _ (.header decoded (eq_of_beq header) (Profile.Checked.require_ok.mp critical)
            (eq_of_beq (Profile.Checked.require_ok.mp version)) checked tail)
      next notHeader =>
        obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
        rw [← Profile.Checked.pure_ok.mp step]
        refine ⟨len, stride, ?_⟩
        intro final out cs hs es tail
        dsimp only at tail
        rw [stride] at tail
        exact ih _ _ _ _ _ (.skip decoded (fun eq => other (by simp [eq]))
          (fun eq => notHeader (by simp [eq])) tail)
  · intro s inv empty
    obtain ⟨_, _, ih⟩ := inv
    have noMore := List.isEmpty_iff.mp empty
    simpa using ih _ _ [] [] [] (by rw [noMore]; exact .done)
  · refine ⟨?_, rfl, ?_⟩
    · exact Nat.add_sub_cancel_left _ _
    · intro final ids cs hs es trace
      exact trace

/-- Raising the end of the scan by one leaves each earlier iteration
    untouched. The loop does not hit the end of its range prematurely. -/
private theorem extend_loop {β : Type} {f : Bytes → β → Check (ForInStep β)}
    (grow : β → β) (aligned : Nat → β → Prop)
    {rows : List Bytes} {initial out : β} (raw : Bytes)
    (checked : forIn rows initial f = .ok out)
    (begin : aligned rows.length initial)
    (preserve : ∀ row s result n, aligned (n+1) s → f row s = .ok result →
      ∃ next, result = .yield next ∧ aligned n next ∧
        f row (grow s) = .ok (.yield (grow next))) :
    aligned 0 out ∧ forIn (rows ++ [raw]) (grow initial) f = forIn [raw] (grow out) f := by
  induction rows generalizing initial with
  | nil =>
    rw [List.forIn_nil, Profile.Checked.pure_ok] at checked
    subst out
    exact ⟨begin, rfl⟩
  | cons head tail ih =>
    rw [List.forIn_cons, Profile.Checked.bind_ok] at checked
    obtain ⟨result, step, checked⟩ := checked
    obtain ⟨next, rfl, align, replay⟩ := preserve head initial result tail.length begin step
    rw [List.cons_append, List.forIn_cons, replay]
    exact ih checked align

private noncomputable def growRange (s : LoopState mode) : LoopState mode :=
  let (current, ids, remaining, report, headers, successors, canvassSeen, rg) := s
  (current, ids, remaining, report, headers, successors, canvassSeen, { rg with stop := rg.stop + 1 })

private def alignedRange (stop n : Nat) (s : LoopState mode) : Prop :=
  let rg := s.2.2.2.2.2.2.2
  rg.start + n = stop ∧ rg.stop = stop ∧ rg.step = 1

/-- Continue only the common scan whose amendment attachments have all
    been consumed. A new definition change therefore lacks a body. -/
private def scanLast (v : View mode) (pos : Nat) (raw : Bytes) : Check (View mode) := do
  let entry ← LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ raw
  if entry.rowType.val == "definition-amend" then throw "row.missing"
  if entry.rowType.val == "ballot-header" then
    require entry.critical "encoding.shape"
    require (entry.version == 1) "row.unknown-critical"
    inspectHeader entry v.ids.length
    return { v with headers := v.headers ++ [(pos,entry)] }
  inspectOther true false entry
  return v

/-- Exact continuation of a successful pre-close scan. All prior
    amendments and header positions are preserved, including on histories
    with interleaved replacements. The new row can still be refused. -/
theorem scan_append (ok : scan start code first entries changes true false = .ok view)
    (raw : Bytes) :
    scan start code first (entries ++ [raw]) changes true false =
      scanLast view (first + entries.length) raw := by
  unfold scan at ok ⊢
  obtain ⟨_, supported, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  split at ok
  · cases ok
  rename_i valid
  obtain ⟨out, loop, finish⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, empty, done⟩ := Profile.Checked.bind_ok.mp finish
  rw [← Profile.Checked.pure_ok.mp done]
  have app := extend_loop growRange (alignedRange (first + entries.length)) raw loop
    ⟨rfl, rfl, rfl⟩ (by
      intro row s result n inv step
      obtain ⟨current, ids, remaining, report, headers, successors, canvassSeen, rg⟩ := s
      dsimp only [alignedRange] at inv
      obtain ⟨len, stop, stride⟩ := inv
      have next : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
        ite_eq_left (by omega)
      have later : Std.Stream.next? { rg with stop := rg.stop + 1 } =
          some (rg.start, { rg with start := rg.start + rg.step, stop := rg.stop + 1 }) :=
        ite_eq_left (by dsimp only; omega)
      dsimp only [growRange] at step ⊢
      rw [next] at step
      rw [later]
      dsimp only at step ⊢
      obtain ⟨entry, decoded, step⟩ := Profile.Checked.bind_ok.mp step
      rw [decoded]
      have length : rg.start + rg.step + n = first + entries.length := by omega
      split at step
      next amend =>
        split at step
        next body definition rest =>
          obtain ⟨_, _, step⟩ := Profile.Checked.bind_ok.mp step
          obtain ⟨link, advanced, step⟩ := Profile.Checked.bind_ok.mp step
          rw [← Profile.Checked.pure_ok.mp step]
          refine ⟨_, rfl, ⟨length, stop, stride⟩, ?_⟩
          simp only [Bind.bind, Except.bind, amend, ↓reduceIte, Bool.false_and, amendmentPosition,
            Bool.false_eq_true, advanced]
          rfl
        next => cases step
      next other =>
        split at step
        next header =>
          obtain ⟨_, critical, step⟩ := Profile.Checked.bind_ok.mp step
          obtain ⟨_, version, step⟩ := Profile.Checked.bind_ok.mp step
          obtain ⟨_, inspected, step⟩ := Profile.Checked.bind_ok.mp step
          rw [← Profile.Checked.pure_ok.mp step]
          refine ⟨_, rfl, ⟨length, stop, stride⟩, ?_⟩
          simp only [Bind.bind, Except.bind, other, header, ↓reduceIte, critical, version, inspected]
          rfl
        next notHeader =>
          obtain ⟨_, checked, step⟩ := Profile.Checked.bind_ok.mp step
          rw [← Profile.Checked.pure_ok.mp step]
          refine ⟨_, rfl, ⟨length, stop, stride⟩, ?_⟩
          simp only [Bind.bind, Except.bind, other, notHeader, checked]
          rfl)
  obtain ⟨endAt, replay⟩ := app
  rw [supported]
  conv => lhs; whnf
  split
  · rename_i _ bad
    cases valid.symm.trans bad
  simp only [List.length_append, List.length_singleton, ← Nat.add_assoc] at replay ⊢
  erw [replay]

  obtain ⟨current, ids, remaining, report, headers, successors, canvassSeen, rg⟩ := out
  have none := List.isEmpty_iff.mp (Profile.Checked.require_ok.mp empty)
  dsimp only at none
  subst remaining
  dsimp only [alignedRange, Nat.add_zero] at endAt
  obtain ⟨last, stop, stride⟩ := endAt
  have next : Std.Stream.next? { rg with stop := rg.stop + 1 } =
      some (rg.start, { rg with start := rg.start + rg.step, stop := rg.stop + 1 }) :=
    ite_eq_left (by dsimp only; omega)
  rw [List.forIn_cons]
  dsimp only [growRange]
  rw [next]
  cases h : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ raw with
  | error => simp only [scanLast, h, Bind.bind, Except.bind]
  | ok e =>
    by_cases amend : (e.rowType.val == "definition-amend") = true
    · simp only [scanLast, h, Bind.bind, Except.bind, amend, ↓reduceIte]
      rfl
    by_cases header : (e.rowType.val == "ballot-header") = true
    · simp only [scanLast, h, Bind.bind, Except.bind, amend, header, ↓reduceIte]
      cases require e.critical "encoding.shape" <;> simp only
      · rfl
      cases require (e.version == 1) "row.unknown-critical" <;> simp only
      · rfl
      cases inspectHeader e ids.length <;> simp only
      · rfl
      simp only [List.forIn_nil, Pure.pure, Except.pure, Bool.false_eq_true, ↓reduceIte,
        List.reverse_cons, last]
      rfl
    · simp only [scanLast, h, Bind.bind, Except.bind, amend, header]
      cases inspectOther true false e <;> rfl

theorem Trace.projection {a code first} {start final : Epoch mode}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes final out report headers successors) :
    out = ids ++ amendmentIds entries ∧
    final.number.toNat = start.number.toNat + changes.length ∧
    changes.length = (amendmentIds entries).length ∧ report.length = changes.length ∧
    final.fields.fixed = start.fields.fixed := by
  induction t with
  | done => simp [amendmentIds]
  | amend decoded kind link _ ih =>
    obtain ⟨order, count, n, size, fixed⟩ := ih
    refine ⟨?_, ?_, ?_, ?_, fixed.trans link.bound.2.2.2⟩
    · simpa [amendmentIds, decoded, kind] using order
    · rw [count, link.successor, List.length_cons]; omega
    · simpa [amendmentIds, decoded, kind] using n
    · simp [size]
  | header decoded kind _ _ _ _ ih => simpa [amendmentIds, decoded, kind] using ih
  | skip decoded other _ _ ih => simpa [amendmentIds, decoded, other] using ih

/-- Each cached successor is the exact supplied definition, in scan order,
    pinned by its matching signed change. -/
theorem Trace.successors_ok {a code first} {start final : Epoch mode}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes final out report headers successors) :
    successors.map Epoch.raw = changes.map Prod.snd ∧
    successors.map Epoch.pin = report.map Change.definition ∧
    successors.map (fun e => e.checked.value) = report.map Change.after := by
  induction t with
  | done => exact ⟨rfl, rfl, rfl⟩
  | amend _ _ link _ ih =>
    simp only [List.map_cons, link.published, ih.1, ih.2.1, ih.2.2, and_self]
  | header _ _ _ _ _ _ ih | skip _ _ _ _ ih => exact ih

/-- Neither attached bodies nor unrelated log entries can add to, omit
    or reorder the authenticated amendment sequence. -/
theorem scan_ok (ok : scan start code first entries changes withRoll throughCanvass = .ok view) :
    view.ids = amendmentIds entries ∧
    view.current.number.toNat = start.number.toNat + view.ids.length ∧
    view.changes.length = view.ids.length ∧ view.current.fields.fixed = start.fields.fixed := by
  obtain ⟨ids, version, count, size, fixed⟩ := (scan_trace ok).projection
  rw [List.nil_append] at ids
  exact ⟨ids, by rw [ids, ← count, version], by rw [size, ids, count], fixed⟩

/-- Each report addresses the corresponding raw log slot and commits
    to exactly the amendment prefix through that slot. The state starts at
    one even when the locked definition has a larger version number. -/
theorem Trace.atChange {a code first} {start final : Epoch mode}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes final out report headers successors)
    {i : Nat} {c : Change} (atReport : report[i]? = some c) :
    c.state = ids.length + i + 1 ∧ c.version.toNat = start.number.toNat + i + 1 ∧
    c.digest = ElectionContext.state code (out.take c.state) ∧
    ∃ j entry, c.position = first + j ∧
      entries[j]? = some (LogEntry.codec.encode entry) ∧
      entry.rowType.val = "definition-amend" ∧ out[ids.length + i]? = some entry.id := by
  induction t generalizing i with
  | done => simp at atReport
  | amend decoded kind link tail ih =>
    cases i with
    | zero =>
      cases Option.some.inj atReport
      refine ⟨by simp, link.successor, ?_, 0, _, rfl, ?_, kind, ?_⟩
      · rw [tail.projection.1, List.take_left]
      · exact congrArg some (LogEntry.decode_ok decoded).1
      · rw [tail.projection.1, List.append_assoc, Nat.add_zero,
          List.getElem?_append_right (Nat.le_refl _), Nat.sub_self]
        rfl
    | succ i =>
      obtain ⟨state, version, digest, j, entry, position, raw, name, id⟩ := ih (i := i) atReport
      simp only [List.length_append, List.length_cons, List.length_nil, link.successor] at state version id
      refine ⟨by omega, by omega, digest, j + 1, entry, by omega, raw, name, ?_⟩
      simpa [Nat.add_assoc, Nat.add_comm 1] using id
  | header _ _ _ _ _ _ ih | skip _ _ _ _ ih =>
    obtain ⟨state, version, digest, j, entry, position, raw, name, id⟩ := ih atReport
    exact ⟨state, version, digest, j + 1, entry, by omega, raw, name, id⟩

structure Result (mode : Definition.Mode) where
  start : Epoch mode
  oldest : UInt64
  view : View mode
  checkpoint : Log.Verified
  ceremony : Ceremony.Result
  projected : List RollAmendment.Evidence

/-- State zero is the lock, independently of its pre-lock version number. -/
def Result.epochAt? (r : Result mode) (state : Nat) : Option (Epoch mode) :=
  (r.start :: r.view.successors)[state]?

private def checkLock (saved : Bool) (history : BallotContext.History) (code : Digest)
    (keys : ElectionLock.Keys) (e : ElectionLock.Evidence) : Check Unit := do
  if saved then return ()
  let _ ← ElectionLock.verify 1 history code keys e
  return ()

/-- Only used at the checked one-row extension below. The new row is read
    from the actual tail following the lock. -/
private def continueScan (v : View mode) (first : Nat) (rest : List Bytes) : Check (View mode) :=
  match rest.getLast? with
  | none => .error "lock.order"
  | some raw => scanLast v (first + (rest.length - 1)) raw

private def verifyCore (mode : Definition.Mode) (pin code : Digest) (x : DefinitionWire.Input)
    (supplied : Option (List RollPrefix.Row)) (throughCanvass : Bool)
    (saved : Option ({e : Epoch mode // e.raw = x.locked ∧ e.pin = pin} × Ceremony.Result ×
      View mode) := none) : Check (Result mode) := do
  require (x.entries.length ≤ 4096 && x.changes.length ≤ 64) "limits.exceeded"
  let rows ← match supplied with
    | none => pure (x.entries.map fun raw => RollPrefix.Row.mk raw none)
    | some rows => do
      require (rows.length ≤ 4096) "limits.exceeded"
      require (rows.map RollPrefix.Row.raw == x.entries) "invalid-wire"
      pure rows
  let ⟨start, _, _⟩ ← match saved with
    | none => epoch mode pin x.locked
    | some prior => pure prior.1
  let drafts ← DefinitionHistory.verify start.checked x.prior
  let d := start.checked
  let a := d.election.authorities
  let log ← a.trust.verify x.note
  require (x.entries.length == log.checkpoint.size &&
    Log.mth x.entries == log.checkpoint.root) "log.root"
  -- Enforce exact attachment placement and reject duplicate ids in both profiles.
  let projected ← RollPrefix.project rows
  let ceremony ← match saved with
    | none => Ceremony.replay d ⟨256,256⟩ rows x.ceremony
    | some prior => pure prior.2.1
  let n := a.guardians.length
  require (ceremony.keys.count.toNat == n && ceremony.entries.length == n * (n+1))
    "ceremony.incomplete"
  let headDigest := ContestProof.digest x.head
  let head ← Roll.readHead d.election.units headDigest x.head
  require (head.size.toNat ≤ d.election.policy.limits.roll) "limits.exceeded"
  let raw :: rest := x.entries.drop ceremony.entries.length | throw "lock.order"
  let lock ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw
  require (lock.rowType.val == "lock") "lock.order"
  let history : BallotContext.History := ⟨pin,headDigest,ceremony.digest,ceremony.keys,[],by decide⟩
  checkLock saved.isSome history code a.recordKeys ⟨lock, x.lock⟩
  let view ← match saved with
    | none => scan start code (ceremony.entries.length + 1) rest x.changes supplied.isSome throughCanvass
    | some prior => continueScan prior.2.2 (ceremony.entries.length + 1) rest
  -- The roll remains locked even if a later version restores its limit.
  require (view.changes.all fun c => head.size.toNat ≤ c.rollLimit) "limits.exceeded"
  return ⟨start,drafts.oldest,view,log,ceremony,projected⟩

/-- Original SVD1 profile. There are no roll-amendment attachments. -/
def verify (mode : Definition.Mode) (pin code : Digest) (x : DefinitionWire.Input) :
    Check (Result mode) :=
  verifyCore mode pin code x none false

/-- Whole-roll rules audit. The caller authenticates the projected
    replacements, roll succession and ballots against these exact rows.
    When throughCanvass is enabled, it must also check the schedule,
    decisions and both close bodies before using the result. -/
def verifyRows (mode : Definition.Mode) (pin code : Digest) (x : DefinitionWire.Input)
    (rows : List RollPrefix.Row) (throughCanvass : Bool := false) : Check (Result mode) :=
  verifyCore mode pin code x (some rows) throughCanvass

private theorem verifyCore_saved {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {start : {e : Epoch mode // e.raw = x.locked ∧ e.pin = pin}}
    {ceremony : Ceremony.Result} {prior : View mode}
    (locked : epoch mode pin x.locked = .ok start)
    (replay : Ceremony.replay start.val.checked ⟨256,256⟩ rows x.ceremony = .ok ceremony)
    (lock : ∃ entry rest, x.entries.drop ceremony.entries.length =
        LogEntry.codec.encode entry :: rest ∧
      (∃ checked, ElectionLock.verify 1
        ⟨pin, ContestProof.digest x.head, ceremony.digest, ceremony.keys, [], by decide⟩
        code start.val.checked.election.authorities.recordKeys ⟨entry, x.lock⟩ = .ok checked) ∧
      continueScan prior (ceremony.entries.length + 1) rest =
        scan start.val code (ceremony.entries.length + 1) rest x.changes true false) :
    verifyCore mode pin code x (some rows) false (some (start, ceremony, prior)) =
      verifyRows mode pin code x rows false := by
  obtain ⟨entry, rest, position, ⟨checked, passed⟩, extended⟩ := lock
  unfold verifyRows verifyCore
  cases h : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (LogEntry.codec.encode entry) with
  | error =>
    simp only [locked, Bind.bind, Except.bind, Pure.pure, Except.pure, replay, position, h]
  | ok actual =>
    obtain ⟨bytes, fits⟩ := LogEntry.decode_ok h
    cases LogEntry.codec.encode_injective (Nat.lt_of_le_of_lt fits (by decide)) bytes
    simp only [locked, Bind.bind, Except.bind, Pure.pure, Except.pure, replay, position, h,
      checkLock, Option.isSome, Bool.false_eq_true, ↓reduceIte, passed, extended]

/-- The same locked authorities authenticate the supplied note and the
    actual lock slot. The election code recomputed from the original pin,
    roll head, ceremony and key material equals the independently supplied
    code. There is no assumption that a digest has a unique preimage. -/
structure Pins (expectedPin expectedCode : Digest) (x : DefinitionWire.Input)
    (rows : List RollPrefix.Row) (r : Result mode) : Prop where
  entries : rows.map RollPrefix.Row.raw = x.entries
  projected : RollPrefix.project rows = .ok r.projected
  locked : r.start.raw = x.locked
  pin : r.start.pin = expectedPin
  signed : r.start.checked.election.authorities.trust.verify x.note = .ok r.checkpoint
  length : rows.length = r.checkpoint.checkpoint.size
  root : Log.mth (rows.map RollPrefix.Row.raw) = r.checkpoint.checkpoint.root
  code : ElectionContext.election r.start.pin (ContestProof.digest x.head)
    r.ceremony.digest r.ceremony.keys = expectedCode
  lock : ∃ entry, (rows.map RollPrefix.Row.raw)[r.ceremony.entries.length]? =
      some (LogEntry.codec.encode entry) ∧
    ∃ verified, ElectionLock.verify 1
      ⟨expectedPin, ContestProof.digest x.head, r.ceremony.digest, r.ceremony.keys, [], by decide⟩
      expectedCode r.start.checked.election.authorities.recordKeys ⟨entry, x.lock⟩ = .ok verified
  successors : r.view.successors.map Epoch.raw = x.changes.map Prod.snd
  definitions : r.view.successors.map Epoch.pin = r.view.changes.map Change.definition

theorem verifyRows_pins {pin : Digest} {x : DefinitionWire.Input} {rows : List RollPrefix.Row}
    {r : Result mode} (ok : verifyRows mode pin code x rows throughCanvass = .ok r) :
    Pins pin code x rows r := by
  unfold verifyRows verifyCore at ok
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, same, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, eq, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [← Profile.Checked.pure_ok.mp eq] at ok
  obtain ⟨⟨start, raw, pinned⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨log, signed, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, checkpoint, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨projected, projectedOk, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 4 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  next bytes rest position =>
    obtain ⟨entry, decoded, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, valid, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨verified, lock, _⟩ := Profile.Checked.bind_ok.mp valid
    obtain ⟨_, scanned, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    rw [← Profile.Checked.pure_ok.mp ok]
    have aligned := (scan_trace scanned).successors_ok
    have entries := eq_of_beq (Profile.Checked.require_ok.mp same)
    have note := Profile.Checked.require_ok.mp checkpoint
    simp only [Bool.and_eq_true, beq_iff_eq] at note
    refine ⟨entries, projectedOk, raw, pinned, signed, ?_, ?_, ?_, ?_, aligned.1, aligned.2.1⟩
    · rw [← List.length_map (f := RollPrefix.Row.raw), entries]
      exact note.1
    · rw [entries]
      exact note.2
    · dsimp only
      rw [pinned]
      exact verified.code.symm.trans verified.pinned
    · refine ⟨entry, ?_, verified, lock⟩
      dsimp only
      rw [entries, ← List.head?_drop, position, List.head?_cons, (LogEntry.decode_ok decoded).1]
  next => cases ok

/-- A successful whole-roll audit returns exactly the replacement evidence
    projected from the authenticated raw entries. Each state after the lock
    retains the supplied definition bytes and the signed amendment's pin. -/
theorem verifyRows_ok {pin : Digest} {x : DefinitionWire.Input} {rows : List RollPrefix.Row}
    {r : Result mode} (ok : verifyRows mode pin code x rows throughCanvass = .ok r) :
    rows.map RollPrefix.Row.raw = x.entries ∧
    RollPrefix.project rows = .ok r.projected ∧
    r.start.raw = x.locked ∧ r.start.pin = pin ∧
    r.view.successors.map Epoch.raw = x.changes.map Prod.snd ∧
    r.view.successors.map Epoch.pin = r.view.changes.map Change.definition := by
  have pins := verifyRows_pins ok
  exact ⟨pins.entries, pins.projected, pins.locked, pins.pin, pins.successors, pins.definitions⟩

theorem replay_facts {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {closed : Bool} {r : Result mode}
    (ok : verifyRows mode pin code x rows closed = .ok r) :
    (∃ start, epoch mode pin x.locked = .ok start ∧ start.val = r.start) ∧
    (∃ drafts, DefinitionHistory.verify r.start.checked x.prior = .ok drafts ∧
      drafts.oldest = r.oldest) ∧
    Ceremony.replay r.start.checked ⟨256,256⟩ rows x.ceremony = .ok r.ceremony ∧
    scan r.start code (r.ceremony.entries.length + 1)
      (x.entries.drop r.ceremony.entries.length).tail x.changes true closed = .ok r.view := by
  unfold verifyRows at ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, eq, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [← Profile.Checked.pure_ok.mp eq] at ok
  obtain ⟨⟨start, raw, pinned⟩, first, ok⟩ := Profile.Checked.bind_ok.mp ok
  dsimp only at ok
  obtain ⟨_, drafts, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, ceremony, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  next bytes rest position =>
    iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, scanned, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    rw [← Profile.Checked.pure_ok.mp ok]
    refine ⟨⟨_, first, rfl⟩, ⟨_, drafts, rfl⟩, ceremony, ?_⟩
    dsimp only
    rw [position]
    exact scanned
  next => cases ok

/-- The ceremony consumes only the initial rows determined by the enrolled
    guardians. A successful replay already had every one of those rows. -/
theorem ceremony_append {caps mode pin raw} {d : Definition.Checked caps mode pin raw}
    {budget : Ceremony.Budget} {rows : List RollPrefix.Row} {bodies : List Bytes}
    {result : Ceremony.Result}
    (ok : Ceremony.replay d budget rows bodies = .ok result)
    (suffix : List RollPrefix.Row) :
    Ceremony.replay d budget (rows ++ suffix) bodies = .ok result := by
  let n := d.election.authorities.guardians.length
  have enough : n * (n + 1) ≤ rows.length := by
    unfold Ceremony.replay at ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, shape, _⟩ := Profile.Checked.bind_ok.mp ok
    have size := eq_of_beq (Bool.and_eq_true_iff.mp (Profile.Checked.require_ok.mp shape)).1
    rw [List.length_take] at size
    exact size ▸ Nat.min_le_right _ _
  unfold Ceremony.replay at ok ⊢
  dsimp only [n] at enough
  simp (config := {zetaHave := true}) only [List.take_append_of_le_length enough]
  exact ok

/-- An append preserves the exact definition, ceremony inputs, roll head,
    lock body, amendment attachments and every row of the prefix. -/
structure AppendInputs (old : DefinitionWire.Input) (prior : List RollPrefix.Row)
    (x : DefinitionWire.Input) (rows : List RollPrefix.Row) : Prop where
  locked : x.locked = old.locked
  bodies : x.ceremony = old.ceremony
  changes : x.changes = old.changes
  head : x.head = old.head
  lock : x.lock = old.lock
  extension : ∃ row, rows = prior ++ [row] ∧ x.entries = old.entries ++ [row.raw]

/-- Reuse the locked definition, ceremony, lock verification and timeline
    scan of this request's authenticated prefix. Inspect the new row. -/
def verifyAppend {pin code : Digest} {old : DefinitionWire.Input} {prior : List RollPrefix.Row}
    (r : Result .test) (x : DefinitionWire.Input) (rows : List RollPrefix.Row)
    (verified : verifyRows .test pin code old prior false = .ok r)
    (append : AppendInputs old prior x rows) : Check (Result .test) :=
  let pins := verifyRows_pins verified
  let start := (⟨r.start, pins.locked.trans append.locked.symm, pins.pin⟩ :
    {e : Epoch .test // e.raw = x.locked ∧ e.pin = pin})
  verifyCore .test pin code x (some rows) false (some (start, r.ceremony, r.view))

/-- Exact equality includes refusals. Bounds, prior definitions, note,
    root, quorum, duplicate IDs, attachment positions, lock slot and
    the effect of the new row are still checked on the new packet. -/
theorem verifyAppend_eq {pin code : Digest} {old : DefinitionWire.Input}
    {prior : List RollPrefix.Row} (r : Result .test) (x : DefinitionWire.Input)
    (rows : List RollPrefix.Row) (verified : verifyRows .test pin code old prior false = .ok r)
    (append : AppendInputs old prior x rows) :
    verifyAppend r x rows verified append =
      verifyRows .test pin code x rows false := by
  obtain ⟨⟨start, read, same⟩, _, ceremony, scanned⟩ := replay_facts verified
  unfold verifyAppend
  apply verifyCore_saved
  · have transport (raw : Bytes) (eq : raw = old.locked)
        (h : r.start.raw = raw ∧ r.start.pin = pin) :
        epoch .test pin raw = .ok ⟨r.start, h⟩ := by
      subst raw
      exact read.trans (congrArg Except.ok (Subtype.ext same))
    exact transport _ append.locked _
  · obtain ⟨row, rfl, _⟩ := append.extension
    rw [append.bodies]
    exact ceremony_append ceremony [row]
  · have pins := verifyRows_pins verified
    obtain ⟨entry, atLock, checked⟩ := pins.lock
    rw [pins.entries] at atLock
    obtain ⟨row, _, appended⟩ := append.extension
    have inside := (List.getElem?_eq_some_iff.mp atLock).1
    rw [← List.head?_drop] at atLock
    obtain ⟨rest, previous⟩ := List.head?_eq_some_iff.mp atLock
    rw [appended, List.drop_append_of_le_length (Nat.le_of_lt inside), previous, List.cons_append]
    refine ⟨entry, rest ++ [row.raw], rfl, ?_, ?_⟩
    · rw [append.head, append.lock]
      exact checked
    · rw [previous, List.tail_cons] at scanned
      rw [append.changes]
      simpa only [continueScan, List.getLast?_concat, List.length_append,
        List.length_singleton, Nat.add_sub_cancel] using (scan_append scanned row.raw).symm

-- The last epoch and the lengths of the two scanned lists follow from
-- the authenticated definition trace, including a lock at state zero.
private theorem last_epoch {a code first} {start last : Epoch mode}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes last out report headers successors) :
    (start :: successors)[successors.length]? = some last := by
  induction t with
  | done => rfl
  | amend _ _ _ _ ih | header _ _ _ _ _ _ ih | skip _ _ _ _ ih => exact ih

theorem verifyRows_current {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {closed : Bool} {r : Result mode}
    (verified : verifyRows mode pin code x rows closed = .ok r) :
    r.epochAt? r.view.ids.length = some r.view.current ∧
    r.view.changes.length = r.view.ids.length ∧
    r.view.successors.length = r.view.ids.length := by
  have ok := (replay_facts verified).2.2.2
  have trace := scan_trace ok
  have len := (scan_ok ok).2.2.1
  have size := congrArg List.length trace.successors_ok.2.1
  rw [List.length_map, List.length_map, len] at size
  exact ⟨by rw [← size]; exact last_epoch trace, len, size⟩

end SafeVote.Format2.DefinitionTimeline
