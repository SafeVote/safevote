import SafeVote.Sig.Keccak

/-! FIPS 202, Algorithm 8, steps 7–10. Squeeze one byte at a time,
permuting the state just before the first byte of each subsequent block. -/
namespace SafeVote.Sig.KeccakSpec
open Keccak

private def readByte (state : State) (pos : Nat) : UInt8 :=
  (state.lane (pos / 8 % 5) (pos / 40) >>> (8 * (pos % 8)).toUInt64).toUInt8

/-- Read the next byte and retain the exact state and cursor for the next request. -/
def next (s : Sponge) : UInt8 × Sponge :=
  let (state, pos) := if s.pos == s.r then (keccakP s.S, 0) else (s.S, s.pos)
  (readByte state pos, {s with S := state, pos := pos + 1})

/-- Read d bytes in order from one sponge. -/
def pull (s : Sponge) : Nat → ByteArray × Sponge
  | 0 => (.empty, s)
  | d+1 =>
    let (bytes, q) := pull s d
    let (b, t) := next q
    (bytes.push b, t)

private abbrev Acc := State × Nat × ByteArray

private def iter (rate : Nat) (acc : Acc) : Id (ForInStep Acc) :=
  let emit := fun state pos => pure (.yield (state, pos + 1, acc.2.2.push (readByte state pos)))
  if acc.2.1 == rate then emit (keccakP acc.1) 0 else emit acc.1 acc.2.1

private def unpack (rate : Nat) (acc : Acc) : ByteArray × Sponge :=
  (acc.2.2, ⟨acc.1, rate, acc.2.1⟩)

private def advance (rate : Nat) (acc : Acc) : Acc :=
  let (b, q) := next ⟨acc.1, rate, acc.2.1⟩
  (q.S, q.pos, acc.2.2.push b)

private theorem iter_eq (rate : Nat) (acc : Acc) : iter rate acc = pure (.yield (advance rate acc)) := by
  by_cases h : acc.2.1 == rate <;> simp [iter, advance, next, h]

private theorem asFold (rate : Nat) (xs : List Nat) (acc : Acc) :
    (forIn (m := Id) xs acc (fun _ a => iter rate a)).run =
    xs.foldl (fun a _ => advance rate a) acc := by
  induction xs generalizing acc with
  | nil => rfl
  | cons j js ih =>
    rw [List.forIn_cons, iter_eq rate acc, List.foldl_cons]
    exact ih _

private theorem advance_unpack (rate : Nat) (acc : Acc) :
    unpack rate (advance rate acc) =
      (let (bytes, q) := unpack rate acc; let (b, t) := next q; (bytes.push b, t)) := by
  obtain ⟨state, pos, bytes⟩ := acc
  by_cases atEnd : pos == rate <;> simp [unpack, advance, next, atEnd]

private theorem folded (s : Sponge) (d : Nat) :
    unpack s.r ((List.range' 0 d).foldl (fun a _ => advance s.r a) (s.S,s.pos,.empty)) =
      pull s d := by
  induction d with
  | zero => rfl
  | succ d ih =>
    rw [List.range'_concat, List.foldl_append]
    simp only [List.foldl_cons, List.foldl_nil, pull, ← ih]
    apply advance_unpack

/-- Both bytes and the state for the next call match, for every starting sponge. -/
theorem squeeze_eq (s : Sponge) (d : Nat) : s.squeeze d = pull s d := by
  unfold Sponge.squeeze
  simp only [Std.Legacy.Range.forIn_eq_forIn_range', Std.Legacy.Range.size, Nat.sub_zero,
    Nat.add_sub_cancel, Nat.div_one]
  change unpack s.r ((forIn (m := Id) (List.range' 0 d) (s.S,s.pos,.empty) (fun _ a => iter s.r a)).run) = _
  rw [asFold, folded]

end SafeVote.Sig.KeccakSpec
