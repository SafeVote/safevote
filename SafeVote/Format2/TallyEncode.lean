import SafeVote.Format2.TallyWire
import SafeVote.Format2.AdmissionWire

/-! # Bounded SVT1 construction

Assemble opaque public bytes and check the entire packet against the existing
reader. Neither this framing check nor the addition of two close rows verifies
a checkpoint, a signature or a tally. The caller still authenticates the
definition, lifecycle and any count rows under independent pins. -/

namespace SafeVote.Format2.TallyEncode
open Profile

private def frame (b : Bytes) : List Bytes := [fixed 4 b.size, b]

private def pair (p : Bytes × Bytes) : List Bytes := frame p.1 ++ frame p.2

private def ballot (b : LockedLog.Earlier) : List Bytes :=
  pair (b.header, b.credential) ++ [fixed 4 b.parts.length] ++ b.parts.flatMap frame

/-- Bound all list walks before collecting references to the payloads.
    Check the sum including every framing word before copying the bytes. -/
private def pack (definition : Bytes) (base : Lifecycle.Input) (suffix : TallyLog.Input) :
    Check Bytes := do
  let x := base.snapshot
  require ((base.bodies.take 257).length ≤ 256 && TallyLog.fits suffix) "limits.exceeded"
  require (Audit.fits x (base.bodies.foldl (fun n b => n + b.size) 0) &&
    x.ballots.all (fun b => b.parts.length ≤ 256)) "limits.exceeded"
  let changes := Attachments.extract x.rows
  let counts := [x.rows.length, x.ceremonyBodies.length, x.roll.length, changes.length,
    x.ballots.length, base.bodies.length, suffix.rows.length]
  let chunks := ["SVT1".toUTF8] ++ counts.map (fixed 4) ++
    [definition, x.note, x.lock, x.rollHead, suffix.note].flatMap frame ++
    x.rows.flatMap (fun row => frame row.raw) ++ x.ceremonyBodies.flatMap frame ++
    x.roll.flatMap pair ++ changes.flatMap (fun c => fixed 4 c.1 :: pair c.2) ++
    x.ballots.flatMap ballot ++ base.bodies.flatMap frame ++
    suffix.rows.flatMap (fun row => pair (row.raw, row.body))
  require (chunks.foldl (fun n b => n + b.size) 0 ≤ TallyWire.maxBytes) "limits.exceeded"
  return join chunks

-- Equality includes every ordered entry, body, credential, part and note.
local instance : DecidableEq RollPrefix.Row := by
  intro x y; cases x; cases y
  simp only [RollPrefix.Row.mk.injEq]
  infer_instance

local instance : DecidableEq LockedLog.Earlier := by
  intro x y; cases x; cases y
  simp only [LockedLog.Earlier.mk.injEq]
  infer_instance

local instance : DecidableEq Audit.Input := by
  intro x y; cases x; cases y
  simp only [Audit.Input.mk.injEq]
  infer_instance

local instance : DecidableEq Lifecycle.Input := by
  intro x y; cases x; cases y
  simp only [Lifecycle.Input.mk.injEq]
  infer_instance

local instance : DecidableEq TallyLog.Row := by
  intro x y; cases x; cases y
  simp only [TallyLog.Row.mk.injEq]
  infer_instance

local instance : DecidableEq TallyLog.Input := by
  intro x y; cases x; cases y
  simp only [TallyLog.Input.mk.injEq]
  infer_instance

def encode (definition : Bytes) (base : Lifecycle.Input) (suffix : TallyLog.Input) :
    Check Bytes :=
  match pack definition base suffix with
  | .error code => .error code
  | .ok raw =>
    match TallyWire.read raw with
    | .error code => .error code
    | .ok decoded =>
      if decoded = (definition, base, suffix) then .ok raw else .error "invalid-wire"

theorem encode_ok {definition raw : Bytes} {base : Lifecycle.Input} {suffix : TallyLog.Input}
    (ok : encode definition base suffix = .ok raw) :
    TallyWire.read raw = .ok (definition, base, suffix) := by
  unfold encode at ok
  split at ok
  · contradiction
  · split at ok
    · contradiction
    · rename_i read
      split at ok
      · rename_i eq
        cases ok
        rw [read, eq]
      · contradiction

/-- Turn the pre-close history into a lifecycle with just the two closes.
    The new witnessed note replaces the pre-close one. -/
def base (x : AdmissionWire.Input) (voting canvass : Bytes × Bytes) (note : Bytes) :
    Lifecycle.Input :=
  ⟨⟨x.rows ++ [⟨voting.1, none⟩, ⟨canvass.1, none⟩], x.rules.ceremony, note,
    x.rules.lock, x.rules.head, x.roll, x.ballots⟩, [voting.2, canvass.2]⟩

/-- SVT1 has no slots for prior definitions or signed definition changes.
    Roll amendments, in contrast, travel with their full attachments. -/
def closed (x : AdmissionWire.Input) (voting canvass : Bytes × Bytes) (note : Bytes) :
    Check Bytes :=
  if !x.rules.prior.isEmpty || !x.rules.changes.isEmpty then .error "class.unsupported"
  else if (x.rows.take 255).length > 254 then .error "limits.exceeded"
  else if x.rows.map RollPrefix.Row.raw != x.rules.entries then .error "invalid-wire"
  else encode x.rules.locked (base x voting canvass note) ⟨note, []⟩

theorem closed_ok {x : AdmissionWire.Input} {voting canvass : Bytes × Bytes} {note raw : Bytes}
    (ok : closed x voting canvass note = .ok raw) :
    TallyWire.read raw = .ok (x.rules.locked, base x voting canvass note, ⟨note, []⟩) := by
  unfold closed at ok
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  split at ok <;> try contradiction
  exact encode_ok ok

end SafeVote.Format2.TallyEncode
