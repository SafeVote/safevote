import SafeVote.Format2.Ceremony
import SafeVote.Format2.ReadinessRow

/-! # Count distinct readiness statements (§9.5)

Readiness rows are skippable. Check every supplied row in its original order
and report whether the distinct guardians reach the definition's threshold.
The caller identifies the rows to inspect. This check does not establish
log inclusion, freshness or that all published statements were supplied. -/
namespace SafeVote.Format2.ReadinessQuorum
open Profile

abbrev Rows := List (LogEntry × Bytes)

/-- Each output index belongs to the signed, proof-checked row at the same
    position. A successful trace consumes both lists completely. -/
inductive Trace (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys) :
    Rows → List UInt64 → Prop where
  | nil : Trace a code keys [] []
  | cons {entry raw rows indices}
      (row : ReadinessRow.Checked a 1 code keys entry raw)
      (rest : Trace a code keys rows indices) :
      Trace a code keys ((entry,raw) :: rows) (row.body.index :: indices)

structure Checked (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (rows : Rows) where
  indices : List UInt64
  validated : Authorities.validate a = .ok ()
  count : keys.count.toNat = a.guardians.length
  trace : Trace a code keys rows indices
  distinct : indices.Nodup

variable {a : Authorities.Block} {code : Digest} {keys : ElectionContext.Keys} {rows : Rows}

def Checked.quorum (c : Checked a code keys rows) : Bool :=
  decide (a.threshold.toNat ≤ c.indices.length)

theorem Trace.coverage {indices : List UInt64} (t : Trace a code keys rows indices) :
    indices.length = rows.length ∧ indices ⊆ a.guardians.map (·.index) := by
  induction t with
  | nil => exact ⟨rfl, List.nil_subset _⟩
  | cons row _ ih =>
    refine ⟨congrArg Nat.succ ih.1, List.cons_subset.mpr ⟨?_, ih.2⟩⟩
    exact List.mem_map.mpr ⟨row.guardian, List.mem_of_getElem? row.declared, row.position⟩

/-- A positive report counts at least k distinct roster members, at most n.
    The count is exactly the number of checked statements. -/
theorem Checked.quorum_bound (c : Checked a code keys rows) (ready : c.quorum = true) :
    c.indices.Nodup ∧ c.indices ⊆ a.guardians.map (·.index) ∧
    c.indices.length = rows.length ∧ a.threshold.toNat ≤ c.indices.length ∧
    c.indices.length ≤ a.guardians.length := by
  obtain ⟨length, roster⟩ := c.trace.coverage
  exact ⟨c.distinct, roster, length, of_decide_eq_true ready,
    by simpa using c.distinct.length_le_of_subset roster⟩

theorem Checked.subthreshold (c : Checked a code keys rows) :
    c.quorum = false ↔ rows.length < a.threshold.toNat := by
  simp [Checked.quorum, c.trace.coverage.1]

private def scan (check : ∀ entry raw, Check (ReadinessRow.Checked a 1 code keys entry raw)) :
    (xs : Rows) → Check {ids : List UInt64 // Trace a code keys xs ids}
  | [] => .ok ⟨[], .nil⟩
  | (entry,raw) :: rest => do
    let row ← check entry raw
    let later ← scan check rest
    return ⟨row.body.index :: later.val, .cons row later.property⟩

/-- For callers already holding an authenticated roster, election code and
    ceremony keys. Derive the common base only once for a nonempty batch. -/
def verifyRows (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (rows : Rows) : Check (Checked a code keys rows) := do
  let n := a.guardians.length
  require (n ≤ 64 && (rows.take (n+1)).length ≤ n) "limits.exceeded"
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok () =>
    if count : keys.count.toNat = a.guardians.length then
      match h : rows with
      | [] => return ⟨[], valid, count, h.symm ▸ Trace.nil, .nil⟩
      | first :: rest =>
        match derived : ReadyBase.derive code with
        | .error reason => throw reason
        | .ok base =>
          let found ← scan (ReadinessRow.verifyAt a valid 1 code keys base derived) (first :: rest)
          if distinct : found.val.Nodup then
            return ⟨found.val, valid, count, h.symm ▸ found.property, distinct⟩
          else throw "proof.ready"
    else throw "ceremony.incomplete"

variable {caps : Definition.Caps} {mode : Definition.Mode} {pin : Digest} {raw : Bytes}

structure Verified (d : Definition.Checked caps mode pin raw) (budget : Ceremony.Budget)
    (entries : List RollPrefix.Row) (bodies : List Bytes) (rollHead expected : Digest)
    (rows : Rows) where
  ceremony : Ceremony.Result
  replayed : Ceremony.replay d budget entries bodies = .ok ceremony
  pinned : ElectionContext.election pin rollHead ceremony.digest ceremony.keys = expected
  checked : Checked d.election.authorities expected ceremony.keys rows

/-- Replay the ceremony under the pinned definition. The caller supplies
    the roll head digest and an independently trusted election code. -/
def verify (d : Definition.Checked caps mode pin raw) (budget : Ceremony.Budget)
    (entries : List RollPrefix.Row) (bodies : List Bytes) (rollHead expected : Digest)
    (rows : Rows) : Check (Verified d budget entries bodies rollHead expected rows) := do
  match replayed : Ceremony.replay d budget entries bodies with
  | .error reason => throw reason
  | .ok ceremony =>
    if pinned : ElectionContext.election pin rollHead ceremony.digest ceremony.keys = expected then
      let checked ← verifyRows d.election.authorities expected ceremony.keys rows
      return ⟨ceremony, replayed, pinned, checked⟩
    else throw "lock.code"

end SafeVote.Format2.ReadinessQuorum
