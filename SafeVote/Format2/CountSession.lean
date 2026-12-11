import SafeVote.Format2.SumProducer

/-! # Incremental authentication of an ordered count prefix

Read the witnessed close once. Each accepted row extends both the fingerprint
stream and the set of log IDs. The only way to recover a session is to replay
its rows against the close. Even a complete session needs a witnessed checkpoint.
-/
namespace SafeVote.Format2.CountSession
open Profile

open RollPrefix (remember)

private def entries (base : Lifecycle.Input) (rows : List TallyLog.Row) :=
  base.snapshot.rows.map RollPrefix.Row.raw ++ rows.map TallyLog.Row.raw

private theorem raw_fullRows (base : Lifecycle.Input) (rows : List TallyLog.Row) :
    ((TallyLog.Input.mk .empty rows).fullRows base).map RollPrefix.Row.raw = entries base rows := by
  simp [TallyLog.Input.fullRows, entries, Function.comp_def]

structure State (pin code : Digest) where
  private mk ::
  closed : SumProducer.Closed pin code
  rows : List TallyLog.Row
  results : List Tally.Result
  private stream : Sig.Keccak.Shake256
  private seen : Std.TreeSet Nat
  private indexed : (entries closed.base rows).foldlM remember ∅ = .ok seen
  /-- Replaying the full log returns exactly the witnessed close’s amendment evidence. -/
  projected : RollPrefix.project ((TallyLog.Input.mk .empty rows).fullRows closed.base) =
    .ok closed.verified.admitted.view.witnessed.evidence
  private absorbed : rows.foldl TallyLog.advance (TallyLog.start closed.verified) = stream
  checked : Tally.Rows closed.verified (TallyLog.start closed.verified) rows results
  bounded : rows.length ≤ (Tally.declared closed.definition).length
  ordered : results.map Tally.Result.contest = (Tally.declared closed.definition).take rows.length
  distinct : (results.map Tally.Result.contest).Nodup

def start (pin code : Digest) (closed : Bytes) : Check (State pin code) := do
  let e ← SumProducer.read pin code closed
  let n := (Tally.declared e.definition).length
  require (0 < n && n ≤ 256) "limits.exceeded"
  match indexed : (entries e.base []).foldlM remember ∅ with
  | .error reason => throw reason
  | .ok seen => return ⟨e, [], [], TallyLog.start e.verified, seen, indexed,
      by simpa [TallyLog.Input.fullRows] using e.verified.admitted.view.witnessed.projected, rfl,
      .nil, Nat.zero_le _, rfl, .nil⟩

variable {pin code : Digest}

/-- Extend the saved fingerprint stream with the exact entry and body just
    authenticated, without hashing earlier rows again. -/
def step (s : State pin code) (r : TallyLog.Row) : Check (State pin code × Bytes) := do
  let ids := Tally.declared s.closed.definition
  if bound : s.rows.length < ids.length then
    match added : remember s.seen r.raw with
    | .error reason => throw reason
    | .ok seen =>
      let ok ← Tally.row s.closed.verified s.stream r
      let out := Tally.result ok.signed.body ok.unknown
      if next : out.contest = ids[s.rows.length] ∧ out.contest ∉ s.results.map Tally.Result.contest then
        let state : State pin code := {
          closed := s.closed
          rows := s.rows ++ [r]
          results := s.results ++ [out]
          stream := TallyLog.advance s.stream r
          seen := seen
          indexed := by
            rw [show entries s.closed.base (s.rows ++ [r]) = entries s.closed.base s.rows ++ [r.raw]
                  by simp [entries], List.foldlM_append, s.indexed]
            change (remember s.seen r.raw >>= fun acc => pure acc) = _
            rw [added]
            rfl
          projected := by
            have kind := (CountRow.bind_ok ok.signed.bound).2.1
            have preserved := RollPrefix.project_append_other s.projected
              (raw_fullRows .. ▸ s.indexed) added ok.decoded (by simp [kind])
            simpa [TallyLog.Input.fullRows] using preserved
          absorbed := by rw [List.foldl_append, s.absorbed]; rfl
          checked := s.checked.append (by rw [s.absorbed]; exact .cons ok .nil)
          bounded := by rw [List.length_append, List.length_singleton]; exact bound
          ordered := by
            rw [List.map_append, s.ordered, List.length_append, List.length_singleton,
              List.take_succ_eq_append_getElem bound]
            exact congrArg (fun id => ids.take s.rows.length ++ [id]) next.1
          distinct := by
            rw [List.map_append, List.nodup_append]
            refine ⟨s.distinct, by simp, ?_⟩
            intro a ha b hb
            obtain rfl : b = out.contest := by simpa using hb
            exact fun eq => next.2 (eq ▸ ha)
        }
        return (state, Cbor.encode (.array (CountRow.statement ok.signed.body)))
      throw "tally.rows"
  throw "tally.rows"

def complete (s : State pin code) : Bool :=
  decide (s.rows ≠ [] ∧ s.rows.length = (Tally.declared s.closed.definition).length)

def State.orderedPrefix (s : State pin code) (positive : s.rows ≠ []) :
    Tally.OrderedPrefix s.closed.verified s.rows :=
  ⟨positive, s.bounded, s.results, s.checked, s.ordered, s.distinct⟩

theorem State.coverage (s : State pin code) (full : complete s = true) :
    TallyLog.Coverage (Tally.declared s.closed.definition) (s.results.map Tally.Result.contest) := by
  have h := of_decide_eq_true full
  exact (s.orderedPrefix h.1).coverage h.2

/-- An amended stream authenticates each row against the prior fingerprint,
    in final contest order, while retaining the row IDs of the original log. -/
structure Amended (pin code : Digest) where
  private mk ::
  base : AmendedCanvass.Input
  closed : AmendedCanvass.Checked .test pin code base
  remaining : List Cbor.Token
  stream : Sig.Keccak.Shake256
  seen : Std.TreeSet Nat

def Amended.start {base : AmendedCanvass.Input} (v : AmendedCanvass.Checked .test pin code base) :
    Check (Amended pin code) := do
  let ids := Tally.declared v.audit.timeline.view.current.checked
  require (!ids.isEmpty && ids.length ≤ 256) "limits.exceeded"
  let seen ← (entries base.lifecycle []).foldlM remember ∅
  return ⟨base,v,ids,TallyLog.startWith v.schedule.canvass,seen⟩

def Amended.step (s : Amended pin code) (r : TallyLog.Row) : Check (Amended pin code × Bytes) := do
  let id :: tail := s.remaining | throw "tally.rows"
  let seen ← remember s.seen r.raw
  let ok ← AmendedTally.row s.closed s.stream r
  require (ok.auth.signed.body.contestId == id) "tally.rows"
  return ({s with remaining := tail, stream := TallyLog.advance s.stream r, seen},
    Cbor.encode (.array (CountRow.statement ok.auth.signed.body)))

inductive Session (pin code : Digest) where
  | ordinary (s : State pin code)
  | amended (s : Amended pin code)

def Session.start (pin code : Digest) (closed : Bytes) : Check (Session pin code) := do
  if SumProducer.isAmended closed then
    let v ← AmendedCanvass.verify .test pin code (← AmendedCanvass.read closed)
    return .amended (← Amended.start v)
  return .ordinary (← CountSession.start pin code closed)

def Session.step (s : Session pin code) (r : TallyLog.Row) : Check (Session pin code × Bytes) := do
  match s with
  | .ordinary st =>
    let (next, raw) ← CountSession.step st r
    return (.ordinary next, raw)
  | .amended st =>
    let (next, raw) ← st.step r
    return (.amended next, raw)

def Session.complete : Session pin code → Bool
  | .ordinary s => CountSession.complete s
  | .amended s => s.remaining.isEmpty

end SafeVote.Format2.CountSession
