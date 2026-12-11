import SafeVote.Format2.TallyLog
import SafeVote.Format2.CountRow
import SafeVote.Format2.SumInput
import SafeVote.Format2.SumShares

/-! # A witnessed integer sum tally for the version-one profile

Each counted contest gets exactly one authenticated row. The statement
fixes the partition and published counts. The verifier reconstructs all
ciphertexts from the closed audit, independently of those claims. -/

namespace SafeVote.Format2.Tally
open Profile Cbor

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}

/-- Only public results are retained. Private evidence never belongs here. -/
structure Result where
  contest : Token
  groups : List (SumGroups.Group × List Nat)
  unknown : List String

def result (b : CountRow.Body) (unknown : List String) : Result :=
  ⟨b.contestId, b.groups.map (fun g => (g.group,g.totals)), unknown⟩

/-- Public inputs for checking every opening in a tally. The root is
    the one signed inside the canvass close, before that entry is appended. -/
structure Parameters where
  code : Digest
  canvassRoot : Digest
  keys : ElectionContext.Keys
  threshold : Nat

def parameters (v : Lifecycle.Checked d code base) : Parameters :=
  ⟨code, v.canvass.body.root, v.admitted.result.keys, d.election.authorities.threshold.toNat⟩

abbrev Opened (params : Parameters) (s : ContestShape) (i : Nat)
    (g : CountRow.Group) (cts : List Cipher) :=
  SumShares.Checked params.code params.canvassRoot s i params.keys
    params.threshold g.group.ballots cts g.totals g.shares

/-- Pair every signed group with its own derived columns, preserving
    its zero-based group index. Neither side may have any leftover item. -/
inductive Groups (params : Parameters) (s : ContestShape) :
    Nat → List CountRow.Group → List (List Cipher) → Prop where
  | nil {i} : Groups params s i [] []
  | cons {i g gs cs rest} (opened : Nonempty (Opened params s i g cs))
      (tail : Groups params s (i+1) gs rest) : Groups params s i (g::gs) (cs::rest)

def groups (params : Parameters) (s : ContestShape)
    (i : Nat) (gs : List CountRow.Group) (cols : List (List Cipher)) :
    Check (PLift (Groups params s i gs cols)) :=
  match gs, cols with
  | [], [] => .ok ⟨.nil⟩
  | g::gs, cs::rest => do
    let ok ← SumShares.verify params.code params.canvassRoot s i params.keys
      params.threshold g.group.ballots cs g.totals g.shares
    let tail ← groups params s (i+1) gs rest
    return ⟨.cons ⟨ok⟩ tail.down⟩
  | _, _ => .error "tally.group"

structure Authenticated (a : Authorities.Block) (code : Digest) (state : Sig.Keccak.Shake256)
    (r : TallyLog.Row) where
  entry : LogEntry
  decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ r.raw = .ok entry
  signed : CountRow.Checked a 1 code entry r.body
  unknown : List String
  fingerprints : Lifecycle.checkHashes (fun _ => state.finish 48) signed.body.fingerprints = .ok unknown

def authenticate (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (state : Sig.Keccak.Shake256) (r : TallyLog.Row) :
    Check (Authenticated a code state r) := do
  match decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ r.raw with
  | .error reason => throw reason
  | .ok entry =>
    require (entry.rowType.val == "count-row") "tally.rows"
    let signed ← CountRow.verifyWith a valid 1 code entry r.body
    let b := signed.body
    match fingerprints : Lifecycle.checkHashes (fun _ => state.finish 48) b.fingerprints with
    | .error reason => throw reason
    | .ok unknown =>
      return ⟨entry,decoded,signed,unknown,fingerprints⟩

structure Verified (v : Lifecycle.Checked d code base) (state : Sig.Keccak.Shake256)
    (r : TallyLog.Row) where
  entry : LogEntry
  decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ r.raw = .ok entry
  signed : CountRow.Checked d.election.authorities 1 code entry r.body
  unknown : List String
  fingerprints : Lifecycle.checkHashes (fun _ => state.finish 48) signed.body.fingerprints = .ok unknown
  grouped : SumInput.Checked v signed.body.contestId (signed.body.groups.map CountRow.Group.group)
  combined : Groups (parameters v) grouped.contest.shape 0 signed.body.groups grouped.outputs

def row (v : Lifecycle.Checked d code base) (state : Sig.Keccak.Shake256)
    (r : TallyLog.Row) : Check (Verified v state r) := do
  let auth ← authenticate d.election.authorities v.valid code state r
  let b := auth.signed.body
  let grouped ← SumInput.verify v b.contestId (b.groups.map CountRow.Group.group)
  let opened ← groups (parameters v) grouped.contest.shape 0 b.groups grouped.outputs
  return ⟨auth.entry,auth.decoded,auth.signed,auth.unknown,auth.fingerprints,grouped,opened.down⟩

inductive Rows (v : Lifecycle.Checked d code base) :
    Sig.Keccak.Shake256 → List TallyLog.Row → List Result → Prop where
  | nil {state} : Rows v state [] []
  | cons {state r rs outs} (ok : Verified v state r)
      (tail : Rows v (TallyLog.advance state r) rs outs) :
      Rows v state (r::rs) (result ok.signed.body ok.unknown :: outs)

private def walk (v : Lifecycle.Checked d code base) (state : Sig.Keccak.Shake256)
    (rows : List TallyLog.Row) : Check { outputs // Rows v state rows outputs } :=
  match rows with
  | [] => .ok ⟨[],.nil⟩
  | r::rs => do
    let ok ← row v state r
    let tail ← walk v (TallyLog.advance state r) rs
    return ⟨result ok.signed.body ok.unknown :: tail.val, .cons ok tail.property⟩

def declared (d : Definition.Checked caps mode pin raw) :=
  d.election.contests.map (fun c => c.shape.id)

structure Checked (v : Lifecycle.Checked d code base) (x : TallyLog.Input) where
  anchored : TallyLog.Anchored v x
  results : List Result
  checked : Rows v (TallyLog.start v) x.rows results
  covered : TallyLog.Coverage (declared d) (results.map Result.contest)

/-- Authenticate every row and its openings before asking witnesses to
    sign the new root. A candidate has no witness authorization. -/
structure Candidate (v : Lifecycle.Checked d code base) (rows : List TallyLog.Row) where
  sumOnly : Definition.sumOnly d.election.contests = true
  results : List Result
  checked : Rows v (TallyLog.start v) rows results
  covered : TallyLog.Coverage (declared d) (results.map Result.contest)

def candidate (v : Lifecycle.Checked d code base) (rows : List TallyLog.Row) :
    Check (Candidate v rows) := do
  let supported ← Definition.requireSumOnly d.election.contests
  require (rows.length == d.election.contests.length) "tally.rows"
  let outputs ← walk v (TallyLog.start v) rows
  let complete ← TallyLog.coverage (declared d) (outputs.val.map Result.contest)
  return ⟨supported.down,outputs.val,outputs.property,complete.down⟩

/-- Recovery follows producer order. A partial prefix authenticates its own
    rows, without claiming coverage or a witnessed checkpoint. -/
structure OrderedPrefix (v : Lifecycle.Checked d code base) (rows : List TallyLog.Row) where
  nonempty : rows ≠ []
  bounded : rows.length ≤ (declared d).length
  results : List Result
  checked : Rows v (TallyLog.start v) rows results
  ordered : results.map Result.contest = (declared d).take rows.length
  distinct : (results.map Result.contest).Nodup

def orderedPrefix (v : Lifecycle.Checked d code base) (rows : List TallyLog.Row) :
    Check (OrderedPrefix v rows) := do
  if bounds : 0 < rows.length ∧ rows.length ≤ (declared d).length then
    let outputs ← walk v (TallyLog.start v) rows
    let ids := outputs.val.map Result.contest
    if order : ids = (declared d).take rows.length ∧ ids.Nodup then
      return ⟨List.ne_nil_of_length_pos bounds.1, bounds.2, outputs.val,
        outputs.property, order.1, order.2⟩
  throw "tally.rows"

/-- A continuation starts at the fingerprint stream obtained by absorbing
    the exact rows of the first segment. -/
theorem Rows.append {v : Lifecycle.Checked d code base} {state : Sig.Keccak.Shake256}
    {rs ss : List TallyLog.Row} {xs ys : List Result}
    (first : Rows v state rs xs)
    (next : Rows v (rs.foldl TallyLog.advance state) ss ys) :
    Rows v state (rs ++ ss) (xs ++ ys) := by
  induction first with
  | nil => exact next
  | cons ok _ ih => exact .cons ok (ih next)

/-- Truncating a checked stream preserves the matching public results. -/
theorem Rows.take {v : Lifecycle.Checked d code base} {state : Sig.Keccak.Shake256}
    {rows : List TallyLog.Row} {outputs : List Result}
    (all : Rows v state rows outputs) (k : Nat) :
    Rows v state (rows.take k) (outputs.take k) := by
  induction all generalizing k with
  | nil => simp only [List.take_nil]; exact .nil
  | cons ok _ ih =>
    cases k with
    | zero => exact .nil
    | succ k => exact .cons ok (ih k)

/-- A shorter nonempty recovery prefix retains the same contest order and
    exactly the first `k` authenticated outputs. -/
theorem OrderedPrefix.take {v : Lifecycle.Checked d code base} {rows : List TallyLog.Row}
    (p : OrderedPrefix v rows) {k : Nat} (positive : 0 < k) (bound : k ≤ rows.length) :
    ∃ q : OrderedPrefix v (rows.take k), q.results = p.results.take k := by
  have len := List.length_take_of_le bound
  refine ⟨⟨List.ne_nil_of_length_pos (len.symm ▸ positive), ?_, p.results.take k,
    p.checked.take k, ?_, ?_⟩, rfl⟩
  · rw [len]
    exact Nat.le_trans bound p.bounded
  · rw [List.map_take, p.ordered, List.take_take, Nat.min_eq_left bound, len]
  · rw [List.map_take]
    exact p.distinct.sublist (List.take_sublist k _)

theorem OrderedPrefix.coverage {v : Lifecycle.Checked d code base} {rows : List TallyLog.Row}
    (p : OrderedPrefix v rows) (full : rows.length = (declared d).length) :
    TallyLog.Coverage (declared d) (p.results.map Result.contest) := by
  refine ⟨p.distinct, ?_⟩
  rw [p.ordered, full, List.take_length]

def OrderedPrefix.toCandidate {v : Lifecycle.Checked d code base} {rows : List TallyLog.Row}
    (p : OrderedPrefix v rows) (full : rows.length = (declared d).length)
    (sumOnly : Definition.sumOnly d.election.contests = true) : Candidate v rows :=
  ⟨sumOnly, p.results, p.checked, p.coverage full⟩

def verify (v : Lifecycle.Checked d code base) (x : TallyLog.Input) : Check (Checked v x) := do
  let anchored ← TallyLog.anchor v x
  let rows ← candidate v x.rows
  return ⟨anchored,rows.results,rows.checked,rows.covered⟩

variable {v : Lifecycle.Checked d code base} {x : TallyLog.Input}

theorem Checked.once (t : Checked v x) (id : Token) :
    (t.results.map Result.contest).count id = if id ∈ declared d then 1 else 0 :=
  t.covered.once id

theorem Rows.authenticated {state : Sig.Keccak.Shake256} {rows : List TallyLog.Row}
    {outputs : List Result} (all : Rows v state rows outputs) {out : Result}
    (mem : out ∈ outputs) :
    ∃ r ∈ rows, ∃ stream, ∃ ok : Verified v stream r,
      out = result ok.signed.body ok.unknown := by
  induction all with
  | nil => simp at mem
  | @cons state r rs outs ok tail ih =>
    rcases List.mem_cons.mp mem with eq | later
    · exact ⟨r, by simp, state, ok, eq⟩
    · obtain ⟨source, inside, verified⟩ := ih later
      exact ⟨source, List.mem_cons_of_mem _ inside, verified⟩

end SafeVote.Format2.Tally
