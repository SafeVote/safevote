import SafeVote.Box.Protocol

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

abbrev Effective := Std.TreeMap Nat Envelope

def nextRevision (m : Effective) (k : Nat) :=
  (m.get? k |>.map Envelope.revision |>.getD 0) + 1

def replace (m : Effective) (b : Envelope) : Check Effective :=
  if b.revision = nextRevision m b.voter then .ok (m.insert b.voter b)
  else .error "revision-conflict"

/-- Every successful step advances exactly one key by one revision. -/
theorem replaced {m m' : Effective} {b : Envelope} (h : replace m b = .ok m') :
    b.revision = nextRevision m b.voter ∧ m'.get? b.voter = some b ∧
    ∀ k, k ≠ b.voter → m'.get? k = m.get? k := by
  unfold replace at h
  split at h
  · cases h
    refine ⟨by assumption, by simp, ?_⟩
    intro k hk
    simp [Std.TreeMap.getElem?_insert, Ne.symm hk]
  · contradiction

structure Board where
  e : Election
  roll : Std.TreeSet Nat := {}
  previous : Nat := 0
  rollHash : Bytes
  count : Nat := 0
  lastTime : Nat := 0
  head : Bytes
  effective : Effective := {}
  target : Option Ticket
  found : Option Nat := none

def beginBoard (pin : Bytes) (wanted : Option Json) : Json → Check Board
  | .arr #[.str "sv-box-1",cfg] => do
    let e ← election pin cfg
    return {e, rollHash := hash "roll" ByteArray.empty, head := hash "start" pin,
            target := ← wanted.mapM (ticket e)}
  | _ => .error "invalid-header"

def Board.register (b : Board) (j : Json) : Check Board := do
  let k ← rsa j
  let n := num k
  require (b.roll.size < b.e.eligible && rsaKey k && n > b.previous &&
    !(b.e.intake :: b.e.witnesses ++ b.e.transport).contains k) "invalid-roll"
  let h := hash "key" (b.rollHash ++ k)
  if b.roll.size + 1 == b.e.eligible then require (h == b.e.roll) "roll-mismatch"
  return {b with previous := n, rollHash := h, roll := b.roll.insert n}

def Board.complete (b : Board) := b.roll.size == b.e.eligible && b.rollHash == b.e.roll

def Board.admit (b : Board) (packet receipt : Json) : Check Board := do
  require (b.complete && b.count < 2^32 - 1) "invalid-record-size"
  let r ← ticket b.e receipt
  require (r.position == b.count && b.lastTime ≤ r.time) "invalid-order"
  let a ← envelope b.e packet
  require (r.tracker == a.tracker && b.roll.contains a.voter) "invalid-admission"
  let updated ← replace b.effective a
  let matched := b.target.any (fun t =>
    t.position == r.position && t.time == r.time && t.tracker == r.tracker)
  return { b with
    effective := updated
    head := hash "link" (b.head ++ r.message b.e)
    count := b.count + 1
    lastTime := r.time
    found := if matched then some a.voter else b.found }

def Board.close (b : Board) := hash "close" (b.e.pin ++ word b.count ++ b.head)

def Board.status (b : Board) : String := Id.run do
  let some t := b.target | return "not-requested"
  if t.position ≥ b.count then return "outside-close"
  let some k := b.found | return "slot-conflict"
  if (b.effective.get? k).any (·.tracker == t.tracker) then return "counted"
  return "superseded"

def Board.aggregate (b : Board) : List Cipher :=
  b.effective.foldl (fun acc _ a => List.zipWith Cipher.times acc a.votes)
    (List.replicate b.e.widths.sum ⟨1,1⟩)

private def partialProof (e : Election) (close : Bytes) (i j : Nat) (ct : Cipher) :
    Json → Check Nat
  | .arr #[value,proof] => do
    let d ← groupPoint value
    let s ← response proof
    require (PublicProof.publicMember d && s.valid) "invalid-share"
    let key := e.shareKey i
    let t := PublicProof.commitments g ct.a key d s
    let data := close ++ word i ++ word j ++ point key ++ ct.bytes ++ point d ++ t
    require (s.c == num (hash "share" data) % q) "invalid-share-proof"
    return d
  | _ => .error "invalid-share"

def decryptionFor (e : Election) (close : Bytes) (cts : List Cipher) : Json → Check (Nat × List Nat)
  | .arr #[id,.arr factors] => do
    let i ← uint id
    require (i ≥ 1 && i ≤ 3 && factors.size == cts.length) "invalid-share-set"
    let mut ds := #[]
    for ct in cts, factor in factors, j in [:factors.size] do
      ds := ds.push (← partialProof e close i j ct factor)
    return (i, ds.toList)
  | _ => .error "invalid-share-set"

def decryption (b : Board) (cts : List Cipher) := decryptionFor b.e b.close cts

/-- Lagrange coefficient for evaluation at zero, with two distinct nonzero indices. -/
def weight (i j : Nat) := j * Nat.powMod ((j + q - i) % q) (q - 2) q % q

/-- All four lists must end together. A short proof cannot truncate a count. -/
def columnsOK (turnout u v : Nat) : List Cipher → List Nat → List Nat → List Nat → Bool
  | [], [], [], [] => true
  | ct :: cs, x :: xs, y :: ys, n :: ns =>
    n ≤ turnout && mul (mul (power x u) (power y v)) (power g n) == ct.b &&
    columnsOK turnout u v cs xs ys ns
  | _, _, _, _ => false

def sumsOK (turnout : Nat) : List Nat → List Nat → Bool
  | [], totals => totals.isEmpty
  | width :: rest, totals =>
    (totals.take width).sum == turnout && sumsOK turnout rest (totals.drop width)

theorem total_accounting {turnout : Nat} {widths totals : List Nat}
    (h : sumsOK turnout widths totals = true) : totals.sum = widths.length * turnout := by
  induction widths generalizing totals with
  | nil => simp [sumsOK] at h; simp [h]
  | cons w ws ih =>
    simp only [sumsOK, Bool.and_eq_true, beq_iff_eq] at h
    have eq := congrArg List.sum (List.take_append_drop w totals)
    rw [List.sum_append, h.1, ih h.2] at eq
    rw [← eq, List.length_cons, Nat.add_mul, Nat.one_mul, Nat.add_comm]

def verifyPair (b : Board) (first second counts : Json) : Check (List Nat) :=
  let cts := b.aggregate
  match decryption b cts first, decryption b cts second, items counts cts.length uint with
  | .ok (i,xs), .ok (j,ys), .ok totals =>
    if i = j then .error "duplicate-guardian"
    else if totals.length != b.e.widths.sum then .error "wrong-total-size"
    else if !columnsOK b.effective.size (weight i j) (weight j i) cts xs ys totals then .error "wrong-total"
    else if !sumsOK b.effective.size b.e.widths totals then .error "contest-total-mismatch"
    else .ok totals
  | .error msg, _, _ | _, .error msg, _ | _, _, .error msg => .error msg

def verifyTotals (b : Board) (shares counts : Json) : Check (List Nat) :=
  match shares with
  | .arr #[first, second] => verifyPair b first second counts
  | _ => .error "need-two-guardians"

/-- Acceptance binds both checked shares to the product derived from this
    board, checks the plaintext relation column by column, and accounts for
    exactly one selection (possibly blank) per contest per effective voter. -/
theorem checked_recount {b : Board} {first second counts : Json} {ns : List Nat}
    (h : verifyPair b first second counts = .ok ns) :
    ∃ i j xs ys, i ≠ j ∧ decryption b b.aggregate first = .ok (i,xs) ∧
      decryption b b.aggregate second = .ok (j,ys) ∧
      columnsOK b.effective.size (weight i j) (weight j i) b.aggregate xs ys ns = true ∧
      sumsOK b.effective.size b.e.widths ns = true ∧
      ns.sum = b.e.widths.length * b.effective.size := by
  unfold verifyPair at h
  dsimp only at h
  split at h <;> try contradiction
  next i xs j ys totals ha hb _ =>
    split at h <;> try contradiction
    next hij =>
      split at h <;> try contradiction
      split at h <;> try contradiction
      next hc =>
        split at h <;> try contradiction
        next hs =>
          cases h
          simp at hc hs
          exact ⟨i,j,xs,ys,hij,ha,hb,hc,hs,total_accounting hs⟩

inductive Stage where
  | rows
  | sealedBoard
  | result (totals : List Nat)

structure Recount where
  board : Board
  stage : Stage := .rows

def step (s : Recount) (row : Json) : Check Recount := do
  let b := s.board
  match s.stage, row with
  | .rows, .arr #[.str "key",k] => return ⟨← b.register k, .rows⟩
  | .rows, .arr #[.str "cast",packet,r] => return ⟨← b.admit packet r, .rows⟩
  | .rows, .arr #[.str "close",signatures] =>
    require (b.complete && quorum b.e.witnesses b.close (← items signatures 4 signer)) "invalid-quorum"
    return ⟨b, .sealedBoard⟩
  | .sealedBoard, .arr #[.str "tally",shares,counts] =>
    return ⟨b, .result (← verifyTotals b shares counts)⟩
  | _,_ => throw "unexpected-row"

def summary (s : Recount) (mode : String) : Check Json := do
  let b := s.board
  require b.complete "incomplete-roll"
  let fields ← match mode, s.stage with
    | "inspect", .rows => pure [("check", toJson "proposed-close")]
    | "aggregate", .sealedBoard =>
      let cts := b.aggregate.map fun ct => Json.arr #[groupJson ct.a, groupJson ct.b]
      pure [("check", toJson "witnessed-aggregate"), ("aggregate", toJson cts)]
    | "recount", .result totals =>
      pure [("check", toJson "verified-recount"), ("totals", toJson totals),
        ("receipt", toJson b.status)]
    | _, _ => throw "wrong-record-stage"
  return Json.mkObj ([("electionPin", hex b.e.pin), ("close", hex b.close),
    ("admissions", toJson b.count), ("turnout", toJson b.effective.size)] ++ fields)

/-- Bounded archive adapter for the same native byte interface as the other checks.
    Larger elections use the incremental reader and the identical state machine. -/
def batch (pin body : Json) : Check Json := do
  let .arr #[requested,.arr rows] := body | throw "invalid-wire"
  let some header := rows[0]? | throw "empty-record"
  let wanted := match requested with
    | .arr #[] => none
    | _ => some requested
  let b ← beginBoard (← hex32 pin) wanted header
  let mut state : Recount := { board := b }
  for row in rows[1...*] do
    state ← step state row
  summary state "recount"

end SafeVote.Box
