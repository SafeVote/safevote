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
    !(b.e.intake :: b.e.witnesses).contains k) "invalid-roll"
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
    require (member d && s.valid) "invalid-share"
    let key := e.shareKey i
    let t := commitments g ct.a key d s
    let data := close ++ word i ++ word j ++ point key ++ ct.bytes ++ point d ++ t
    require (s.c == num (hash "share" data) % q) "invalid-share-proof"
    return d
  | _ => .error "invalid-share"

private def decryption (b : Board) (cts : List Cipher) : Json → Check (Nat × List Nat)
  | .arr #[id,.arr factors] => do
    let i ← uint id
    require (i ≥ 1 && i ≤ 3 && factors.size == cts.length) "invalid-share-set"
    let mut ds := #[]
    for ct in cts, factor in factors, j in [:factors.size] do
      ds := ds.push (← partialProof b.e b.close i j ct factor)
    return (i, ds.toList)
  | _ => .error "invalid-share-set"

/-- Lagrange coefficient for evaluation at zero, with two distinct nonzero indices. -/
def weight (i j : Nat) := j * Nat.powMod ((j + q - i) % q) (q - 2) q % q

def verifyTotals (b : Board) (shares counts : Json) : Check (List Nat) := do
  let .arr #[first,second] := shares | throw "need-two-guardians"
  let cts := b.aggregate
  let (i,xs) ← decryption b cts first
  let (j,ys) ← decryption b cts second
  require (i != j) "duplicate-guardian"
  let totals ← items counts cts.length uint
  require (totals.length == b.e.widths.sum && cts.length == totals.length) "wrong-total-size"
  let u := weight i j
  let v := weight j i
  for ct in cts, x in xs, y in ys, n in totals do
    require (n ≤ b.effective.size &&
      mul (mul (power x u) (power y v)) (power g n) == ct.b) "wrong-total"
  let mut rest := totals
  for width in b.e.widths do
    require ((rest.take width).sum == b.effective.size) "contest-total-mismatch"
    rest := rest.drop width
  return totals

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

end SafeVote.Box
