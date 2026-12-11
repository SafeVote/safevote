import SafeVote.Format2.HistoryWire

/-! # Bounded offline transport for witnessed definition changes

Only the log supplies amendment positions. Drafts run backwards from
the locked definition. Amendment pairs run forwards after the lock. -/
namespace SafeVote.Format2.DefinitionWire
open Profile

def maxBytes : Nat := 16 * 1024 * 1024

structure Input where
  locked : Bytes
  head : Bytes
  lock : Bytes
  note : Bytes
  prior : List Bytes
  entries : List Bytes
  ceremony : List Bytes
  changes : List (Bytes × Bytes)

private def pairs : List Bytes → Check (List (Bytes × Bytes))
  | [] => .ok []
  | x :: y :: rest => (pairs rest).map ((x, y) :: ·)
  | [_] => .error "invalid-wire"

/-- Pairing amendment fields preserves every byte and consumes two fields
    per returned amendment. -/
theorem pairs_ok {xs : List Bytes} {ps : List (Bytes × Bytes)} (ok : pairs xs = .ok ps) :
    ps.flatMap (fun p => [p.1, p.2]) = xs ∧ xs.length = 2 * ps.length := by
  induction xs using pairs.induct generalizing ps with
  | case1 => cases ok; exact ⟨rfl, rfl⟩
  | case2 a b xs ih =>
    rw [pairs] at ok
    cases h : pairs xs with
    | error => rw [h] at ok; contradiction
    | ok rest =>
      rw [h] at ok
      obtain rfl := Except.ok.inj ok
      obtain ⟨bytes, len⟩ := ih h
      simp only [List.flatMap_cons, bytes, List.cons_append, List.nil_append, List.length_cons]
      exact ⟨trivial, by omega⟩
  | case3 => contradiction

def read (input : Bytes) : Check Input := do
  require (input.size ≤ maxBytes) "limits.exceeded"
  require (20 ≤ input.size && input.extract 0 4 == "SVD1".toUTF8) "invalid-wire"
  let prior := HistoryWire.word input 4
  let entries := HistoryWire.word input 8
  let ceremony := HistoryWire.word input 12
  let changes := HistoryWire.word input 16
  require (prior ≤ 64 && entries ≤ 4096 && ceremony ≤ 256 && changes ≤ 64) "limits.exceeded"
  let (values, pos) ← HistoryWire.fields input 20 (4 + prior + entries + ceremony + 2 * changes)
  require (pos == input.size) "invalid-wire"
  let locked :: head :: lock :: note :: rest := values | throw "invalid-wire"
  let (drafts, rest) := rest.splitAt prior
  let (rows, rest) := rest.splitAt entries
  let (bodies, rest) := rest.splitAt ceremony
  return ⟨locked, head, lock, note, drafts, rows, bodies, ← pairs rest⟩

end SafeVote.Format2.DefinitionWire
