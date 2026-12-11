import SafeVote.Format2.ZeroReport

/-! # Locate a zero report inside a supplied log

A report may describe an earlier prefix. Its size cannot include the report
itself or any later entry. The enclosing reader authenticates the checkpoint,
the definition and the election code. -/
namespace SafeVote.Format2.ZeroReport
open Profile

structure Located (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entries : List Bytes) (position : Nat) (raw : Bytes) where
  encoded : Bytes
  entry : LogEntry
  size : Nat
  found : entries[position]? = some encoded
  decoded : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ encoded = .ok entry
  earlier : size ≤ position
  checked : Checked a version code (entries.take size) entry raw

/-- Read the entry from the log itself. The public size selects the prefix
    and the checker requires that same size in the signed statement. -/
def verifyAt (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entries : List Bytes) (position : Nat) (raw : Bytes) :
    Check (Located a version code entries position raw) := do
  match found : entries[position]? with
  | none => throw "row.missing"
  | some bytes =>
    match decoded : LogEntry.decodeRow ⟨16, Log.maxEntryBytes⟩ bytes with
    | .error reason => throw reason
    | .ok entry =>
      let [.uint n] := entry.publicFields | throw "row.public"
      if earlier : n.toNat ≤ position then
        let checked ← verify a version code (entries.take n.toNat) entry raw
        return ⟨bytes, entry, n.toNat, found, decoded, earlier, checked⟩
      throw "report.zero"

theorem Located.boundary {a version code entries position raw}
    (r : Located a version code entries position raw) :
    r.checked.body.size.toNat = r.size ∧ r.size ≤ position ∧ position < entries.length := by
  have inside := List.getElem?_eq_some_iff.mp r.found
  exact ⟨r.checked.position.trans (List.length_take_of_le (Nat.le_trans r.earlier (Nat.le_of_lt inside.choose))),
    r.earlier, inside.choose⟩

end SafeVote.Format2.ZeroReport
