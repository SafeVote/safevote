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

/-- Anchoring checks the original prefix and suffix bytes against the trust
    pinned at lock. The caller separately authenticates the closed prefix. -/
structure AnchoredWith (trust : Log.CheckpointTrust) (base : Lifecycle.Input) (x : Input) where
  log : Log.Verified
  signed : trust.verify x.note = .ok log
  size : (x.entries base).length = log.checkpoint.size
  root : Log.mth (x.entries base) = log.checkpoint.root
  projected : ∃ changes, RollPrefix.project (x.fullRows base) = .ok changes

def anchorWith (trust : Log.CheckpointTrust) (base : Lifecycle.Input) (x : Input) :
    Check (AnchoredWith trust base x) := do
  require (fits x) "limits.exceeded"
  match signed : trust.verify x.note with
  | .error reason => throw reason
  | .ok log =>
    if size : (x.entries base).length = log.checkpoint.size then
      if root : Log.mth (x.entries base) = log.checkpoint.root then
        -- This also checks duplicate row IDs across the boundary.
        match read : RollPrefix.project (x.fullRows base) with
        | .error reason => throw reason
        | .ok changes => return ⟨log,signed,size,root,changes,read⟩
    throw "log.root"

abbrev Anchored (_v : Lifecycle.Checked d code base) (x : Input) :=
  AnchoredWith d.election.authorities.trust base x

def anchor (v : Lifecycle.Checked d code base) (x : Input) : Check (Anchored v x) :=
  anchorWith d.election.authorities.trust base x

variable {v : Lifecycle.Checked d code base} {x : Input}

/-- The appended rows preserve the original checkpoint and exact closing
    entry. The source can be any authenticated lifecycle with these facts. -/
theorem AnchoredWith.extends_prefix {trust : Log.CheckpointTrust} {record : Lifecycle.Schedule}
    {first : Log.Checkpoint} (a : AnchoredWith trust base x)
    (positioned : Lifecycle.Positioned base record)
    (length : base.snapshot.rows.length = first.size)
    (root : Log.mth (base.snapshot.rows.map RollPrefix.Row.raw) = first.root) :
    a.log.checkpoint.size = first.size + x.rows.length ∧
      Log.mth ((x.entries base).take first.size) = first.root ∧
      (x.entries base)[record.canvass.position]? =
        some (LogEntry.codec.encode record.canvass.entry) := by
  have bound : record.canvass.position < (base.snapshot.rows.map RollPrefix.Row.raw).length := by
    rw [List.length_map, ← positioned.2.1]
    omega
  refine ⟨?_, ?_, ?_⟩
  · rw [← a.size, Input.entries, List.length_append, List.length_map, List.length_map, ← length]
  · rw [← length, Input.entries, List.take_append_of_le_length (by simp)]
    rw [← List.map_take, List.take_length]
    exact root
  · rw [Input.entries, List.getElem?_append_left bound]
    exact positioned.2.2.2

/-- The final witnessed tree extends the earlier checkpoint by exactly
    the supplied suffix. The earlier checkpoint includes the canvass row.
    Its root is distinct in meaning from the root signed *inside* that row. -/
theorem Anchored.extends_canvass (a : Anchored v x) :
    let first := v.admitted.view.witnessed.log.checkpoint
    a.log.checkpoint.size = first.size + x.rows.length ∧
      Log.mth ((x.entries base).take first.size) = first.root ∧
      (x.entries base)[v.record.canvass.position]? =
        some (LogEntry.codec.encode v.record.canvass.entry) :=
  a.extends_prefix v.positioned v.admitted.view.witnessed.length v.admitted.view.witnessed.root

/-- Consume the original stream through and including the canvass row.
    The boundary's chunks already include all named objects before it. -/
def startWith (b : Lifecycle.Boundary) : Sig.Keccak.Shake256 :=
  (b.stream.update (LogEntry.codec.encode b.entry)).update b.body

def start (v : Lifecycle.Checked d code base) : Sig.Keccak.Shake256 :=
  startWith v.record.canvass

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
