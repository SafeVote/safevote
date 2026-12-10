import SafeVote.Format2.Lifecycle

/-! # Anchoring sum rows to one witnessed canvass

Accept a suffix only through its own final signed checkpoint. Reconstruct
the entire log from the exact bytes already verified through canvass and
every new entry. The caller never supplies a precomputed prefix root. -/

namespace SafeVote.Format2.TallyLog
open Profile Cbor

structure Row where
  raw : Bytes
  body : Bytes

structure Input where
  note : Bytes
  rows : List Row

/-- Local workload cap, independent of the format's per-row wire limit. -/
def fits (x : Input) : Bool :=
  (x.rows.take 257).length ≤ 256 && x.note.size ≤ Log.maxNoteBytes &&
    x.rows.foldl (fun size row => size + row.raw.size + row.body.size) 0 ≤ 64 * 1024 * 1024

def Input.entries (x : Input) (base : Lifecycle.Input) :=
  base.snapshot.rows.map RollPrefix.Row.raw ++ x.rows.map Row.raw

def Input.fullRows (x : Input) (base : Lifecycle.Input) :=
  base.snapshot.rows ++ x.rows.map (fun r => RollPrefix.Row.mk r.raw none)

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}

structure Anchored (v : Lifecycle.Checked d code base) (x : Input) where
  log : Log.Verified
  signed : d.election.authorities.trust.verify x.note = .ok log
  size : (x.entries base).length = log.checkpoint.size
  root : Log.mth (x.entries base) = log.checkpoint.root
  projected : ∃ changes, RollPrefix.project (x.fullRows base) = .ok changes

def anchor (v : Lifecycle.Checked d code base) (x : Input) : Check (Anchored v x) := do
  require (fits x) "limits.exceeded"
  match signed : d.election.authorities.trust.verify x.note with
  | .error reason => throw reason
  | .ok log =>
    if size : (x.entries base).length = log.checkpoint.size then
      if root : Log.mth (x.entries base) = log.checkpoint.root then
        -- This also checks duplicate row IDs across the boundary.
        match read : RollPrefix.project (x.fullRows base) with
        | .error reason => throw reason
        | .ok changes => return ⟨log,signed,size,root,changes,read⟩
    throw "log.root"

variable {v : Lifecycle.Checked d code base} {x : Input}

/-- The final witnessed tree extends the earlier checkpoint by exactly
    the supplied suffix. The earlier checkpoint includes the canvass row.
    Its root is distinct in meaning from the root signed *inside* that row. -/
theorem Anchored.extends_canvass (a : Anchored v x) :
    let first := v.admitted.view.witnessed.log.checkpoint
    a.log.checkpoint.size = first.size + x.rows.length ∧
      Log.mth ((x.entries base).take first.size) = first.root ∧
      (x.entries base)[v.record.canvass.position]? =
        some (LogEntry.codec.encode v.record.canvass.entry) := by
  dsimp only
  have length := v.admitted.view.witnessed.length
  have bound : v.record.canvass.position < (base.snapshot.rows.map RollPrefix.Row.raw).length := by
    rw [List.length_map, ← v.positioned.2.1]
    omega
  refine ⟨?_, ?_, ?_⟩
  · rw [← a.size, Input.entries, List.length_append, List.length_map, List.length_map, ← length]
  · rw [← length, Input.entries, List.take_append_of_le_length (by simp)]
    rw [← List.map_take, List.take_length]
    exact v.admitted.view.witnessed.root
  · rw [Input.entries, List.getElem?_append_left bound]
    exact v.positioned.2.2.2

/-- Consume the original stream through and including the canvass row.
    The boundary's chunks already include all named objects before it. -/
def start (v : Lifecycle.Checked d code base) : Sig.Keccak.Shake256 :=
  let b := v.record.canvass
  (b.stream.update (LogEntry.codec.encode b.entry)).update b.body

def advance (state : Sig.Keccak.Shake256) (r : Row) :=
  (state.update r.raw).update r.body

/-- A sum contest must appear once even if it received no ballot.
    The wire order of contests is unrestricted. -/
structure Coverage (expected found : List Token) : Prop where
  distinct : found.Nodup
  exact : found.Perm expected

def coverage (expected found : List Token) : Check (PLift (Coverage expected found)) :=
  if distinct : found.Nodup then
    if same : found.isPerm expected = true then
      .ok ⟨⟨distinct, List.isPerm_iff.mp same⟩⟩
    else .error "tally.rows"
  else .error "tally.rows"

theorem Coverage.once {expected found : List Token} (c : Coverage expected found) (id : Token) :
    found.count id = if id ∈ expected then 1 else 0 := by
  rw [c.distinct.count]
  simp only [c.exact.mem_iff]

end SafeVote.Format2.TallyLog
