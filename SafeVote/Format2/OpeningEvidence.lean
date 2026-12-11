import SafeVote.Format2.ReadinessQuorum
import SafeVote.Format2.ZeroReportLog

/-! # Opening evidence from a single supplied log (§§2.5, 9.5, 12)

The caller authenticates the snapshot, election code, authorities and ceremony
keys together and enforces the surrounding lifecycle. Supply only the supported
readiness and zero-report bodies, interleaved in log order. Both kinds are
optional. The verifier discovers their positions by reading every entry.

Local limits are 64 guardians, 4096 log entries and 128 bodies. Entries and
bodies have separate 16 MiB totals.
Each zero report is charged for all entries through its position, even when
it signs a shorter prefix. These charges may total at most 16384 entries and
64 MiB, bounding repeated position lookups, decoding and Merkle hashing. -/
namespace SafeVote.Format2.OpeningEvidence
open Profile

def supported (e : LogEntry) : Bool :=
  e.version == 1 && (e.rowType.val == "zero-report" || e.rowType.val == "readiness")

/-- Only supported rows consume a body. Each zero report is located in the
    original log, and the readiness verifier receives the remaining projection. -/
inductive Trace (a : Authorities.Block) (code : Digest) (all : List Bytes) :
    Nat → List Bytes → List Bytes → List Nat → ReadinessQuorum.Rows → Prop where
  | nil {i} : Trace a code all i [] [] [] []
  | zero {i raw e body es bs zs rs}
      (decoded : LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw = .ok e)
      (kind : e.rowType.val = "zero-report") (version : e.version = 1)
      (skippable : e.critical = false)
      (report : ZeroReport.Located a 1 code all i body)
      (rest : Trace a code all (i+1) es bs zs rs) :
      Trace a code all i (raw :: es) (body :: bs) (i :: zs) rs
  | ready {i raw e body es bs zs rs}
      (decoded : LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw = .ok e)
      (kind : e.rowType.val = "readiness") (version : e.version = 1)
      (skippable : e.critical = false)
      (rest : Trace a code all (i+1) es bs zs rs) :
      Trace a code all i (raw :: es) (body :: bs) zs ((e,body) :: rs)
  | other {i raw e es bs zs rs}
      (decoded : LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw = .ok e)
      (skip : supported e = false)
      (rest : Trace a code all (i+1) es bs zs rs) :
      Trace a code all i (raw :: es) bs zs rs

structure Checked (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (entries bodies : List Bytes) where
  zeros : List Nat
  rows : ReadinessQuorum.Rows
  trace : Trace a code entries 0 entries bodies zeros rows
  ready : ReadinessQuorum.Checked a code keys rows

def withinBudget (zeroEntries zeroBytes : Nat) : Bool :=
  zeroEntries ≤ 16384 && zeroBytes ≤ 64 * 1024 * 1024

private def fits (limit : Nat) (items : List Bytes) : Bool :=
  (items.take (limit+1)).length ≤ limit &&
    items.foldl (fun n b => n + b.size) 0 ≤ 16 * 1024 * 1024

-- Other critical rows have their own verifiers. This collector cannot
-- silently pass an unknown critical type or a new critical version.
private def knownCritical (e : LogEntry) : Bool :=
  e.version == 1 && ["ceremony-commit", "ceremony-share", "ceremony-final", "lock",
    "ballot-header", "roll-amend", "definition-amend", "decision", "close-row",
    "mix-row", "open-row", "ballots-row", "count-row"].contains e.rowType.val

private def scan (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (all supplied : List Bytes) (i bytes zeroEntries zeroBytes : Nat) (seen : Std.TreeSet Nat)
    (zeros : List Nat) (ready : ReadinessQuorum.Rows) (entries bodies : List Bytes)
    (extend : ∀ zs rs, Trace a code all i entries bodies zs rs →
      Trace a code all 0 all supplied (zeros.reverse ++ zs) (ready.reverse ++ rs)) :
    Check (Checked a code keys all supplied) :=
  match entries with
  | [] =>
    match bodies with
    | _ :: _ => .error "encoding.shape"
    | [] => do
      let checked ← ReadinessQuorum.verifyRows a code keys ready.reverse
      return ⟨zeros.reverse, ready.reverse, by
        simpa only [List.append_nil] using extend [] [] .nil, checked⟩
  | raw :: es =>
    match decoded : LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ raw with
    | .error reason => .error reason
    | .ok e =>
      let id := num e.id.val
      let total := bytes + raw.size
      if seen.contains id then .error "row.duplicate"
      else if skip : supported e = false then
        if e.critical && !knownCritical e then .error "row.unknown-critical"
        else scan a code keys all supplied (i+1) total zeroEntries zeroBytes (seen.insert id)
          zeros ready es bodies fun zs rs tail => extend zs rs (.other decoded skip tail)
      else if flag : e.critical = false then
        match bodies with
        | [] => .error "row.missing"
        | body :: bs =>
          have pick : e.version = 1 ∧ (e.rowType.val = "zero-report" ∨ e.rowType.val = "readiness") := by
            simpa only [supported, Bool.not_eq_false, Bool.and_eq_true, Bool.or_eq_true,
              beq_iff_eq] using skip
          if zero : e.rowType.val = "zero-report" then
            let cost := zeroEntries + i + 1
            let volume := zeroBytes + total
            if withinBudget cost volume then
              match ZeroReport.verifyAt a 1 code all i body with
              | .error reason => .error reason
              | .ok report =>
                scan a code keys all supplied (i+1) total cost volume (seen.insert id)
                  (i :: zeros) ready es bs fun zs rs tail => by
                    rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                    exact extend _ _ (.zero decoded zero pick.1 flag report tail)
            else .error "limits.exceeded"
          else
            scan a code keys all supplied (i+1) total zeroEntries zeroBytes (seen.insert id)
              zeros ((e,body) :: ready) es bs fun zs rs tail => by
                rw [List.reverse_cons, List.append_assoc, List.singleton_append]
                exact extend _ _ (.ready decoded (pick.2.resolve_left zero) pick.1 flag tail)
      else .error "encoding.shape"

def verify (a : Authorities.Block) (code : Digest) (keys : ElectionContext.Keys)
    (entries bodies : List Bytes) : Check (Checked a code keys entries bodies) := do
  require (fits 4096 entries && fits 128 bodies && a.guardians.length ≤ 64) "limits.exceeded"
  scan a code keys entries bodies 0 0 0 0 ∅ [] [] entries bodies fun _ _ trace => trace

end SafeVote.Format2.OpeningEvidence
