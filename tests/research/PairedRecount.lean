import SafeVote.Format2.SumShares
import SafeVote.Sig.Ecdsa

/-! Research-only timing of the public arithmetic after the counted set and keys
    have been supplied. This executable does not accept an election wire format. -/

open SafeVote SafeVote.Profile SafeVote.Cbor
namespace PairedRecount

-- Test-only POSIX process clock paired with Lean's monotonic wall clock.
@[extern "sv_recount_cpu_nanos"] private opaque cpuNanos : BaseIO Nat

open Sig.Ecdsa (Projective P384 Point)
private abbrev P := Projective

private instance : BEq P where
  beq a b := P384.toAffine a == P384.toAffine b

private def gen := P384.G.toProjective

private def encodePoint (a : P) : Bytes :=
  match P384.toAffine a with
  | .infinity => zeros 49
  | .affine x y => (ByteArray.empty.push (2 + y % 2).toUInt8) ++ fixed 48 x

-- Use the existing public scalar multiplication, projective addition and SP
-- 800-186 parameters. Coordinate input comes only from this in-memory fixture.
private def curve : Suite P where
  q := P384.n
  one := .infinity
  g := gen
  gInv := (Point.affine P384.Gx (P384.p - P384.Gy)).toProjective
  mul := P384.add
  power a n := (P384.combination 0 n (P384.toAffine a)).toProjective
  member a :=
    let pt := P384.toAffine a
    pt == .infinity || (P384.validPublicKey pt && P384.combination 0 P384.n pt == .infinity)
  eltBytes := 49
  encode := encodePoint
  scalarBytes := 48
  challenge bytes := num (Sig.Sha512.sha512 bytes) % P384.n

private def period (contest : Nat) := #[3, 5, 7, 11][contest]!

private def marked (ballot column : Nat) : Bool :=
  let r := ballot % period (column / 2)
  if column % 2 == 0 then r == 0 else r == 1 || r == 2

-- Closed-form reference independent of the loop that marks the fixture.
private def total (ballots column : Nat) : Nat :=
  let d := period (column / 2)
  if column % 2 == 0 then (ballots + d - 1) / d
  else (ballots + d - 2) / d + (ballots + d - 3) / d

private def scope (j i : Nat) : Format2.SumShares.Scope :=
  let names : Array Token := #[.of "city", .of "town", .of "ward"]
  let contest := names[j / 2]?.getD (.of "school")
  ⟨⟨zeros 32, by decide⟩, ⟨fixed 32 1, fixed_size ..⟩, contest, 0, (j % 2).toUInt64, i.toUInt64⟩

-- The integer share input splits commitments at 512. Use the actual suite
-- width. All other fields are identical to the public sum-opening transcript.
private def shareInput (s : Suite G) (pos : Format2.SumShares.Scope)
    (key : Bytes) (ct : Cipher G) (factor commits : Bytes) : Bytes :=
  "sv2/share".toUTF8.push 0 ++ encode (.array [.bytes pos.code.val, .bytes pos.root.val,
    .array [.text "sum", .text pos.contest.val, .uint pos.group, .uint pos.column],
    .uint pos.guardian, .bytes key, .array [.bytes (s.encode ct.a), .bytes (s.encode ct.b)],
    .bytes factor, .array [.bytes (commits.extract 0 s.eltBytes),
      .bytes (commits.extract s.eltBytes commits.size)]])

example (pos : Format2.SumShares.Scope) (key factor commits : Bytes) (ct : Cipher) :
    shareInput int4096 pos key ct factor commits = pos.input key ct factor commits := rfl

private structure Opening (G : Type) where
  factor : G
  proof : Response

private structure Column (G : Type) where
  cells : Array (Cipher G)
  shares : List (Opening G)
  claim : Nat
  deriving Inhabited

private def witness (s : Suite G) (label : String) : Nat :=
  s.challenge ("CURVE-06 synthetic " ++ label).toUTF8 % (s.q - 1) + 1

private def makeColumn (s : Suite G) (ballots j : Nat) (key : G) (secrets : List Nat) :
    Column G := Id.run do
  -- Public synthetic nonces form one progression per column. This keeps setup
  -- linear in additions. These predictable nonces are unsuitable for voting.
  let start := witness s s!"start {j}"
  let step := witness s s!"step {j}"
  let mut pad := s.power s.g start
  let mut mask := s.power key start
  let dp := s.power s.g step
  let dm := s.power key step
  let mut cells := Array.emptyWithCapacity ballots
  for b in [0:ballots] do
    cells := cells.push ⟨pad, if marked b j then s.mul mask s.g else mask⟩
    pad := s.mul pad dp
    mask := s.mul mask dm
  -- Compute the prover's aggregate independently of the verifier's cell scan.
  let sum := (ballots * start + ballots * (ballots - 1) / 2 * step) % s.q
  let claim := total ballots j
  let ct := s.lifted key sum claim
  let shares := secrets.zipIdx.map fun (secret, k) =>
    let f := s.power ct.a secret
    let pk := s.encode (s.power s.g secret)
    let u := witness s s!"proof {j} {k}"
    let commits := s.encode (s.power s.g u) ++ s.encode (s.power ct.a u)
    let c := s.challenge (shareInput s (scope j (k+1)) pk ct (s.encode f) commits)
    ⟨f, ⟨c, (u + s.q - c * secret % s.q) % s.q⟩⟩
  return ⟨cells, shares, claim⟩

@[noinline] private def checkColumn [BEq G] (s : Suite G) (ballots j : Nat) (keys : List G)
    (weights : List Nat) (col : Column G) : Bool := Id.run do
  unless col.cells.size == ballots && keys.length == 2 && col.shares.length == 2 do return false
  let ct := col.cells.foldl s.times ⟨s.one, s.one⟩
  unless s.member ct.a && s.member ct.b do return false
  for ((pk, sh), k) in (keys.zip col.shares).zipIdx do
    unless s.validResponse sh.proof && s.member sh.factor do return false
    let commits := s.commitments s.g ct.a pk sh.factor sh.proof
    let c := s.challenge (shareInput s (scope j (k+1)) (s.encode pk) ct (s.encode sh.factor) commits)
    unless sh.proof.c == c do return false
  return s.columnOK ballots weights ct (col.shares.map (·.factor)) col.claim

private def run [BEq G] (name : String) (s : Suite G) (ballots : Nat) : IO Unit := do
  let secret := witness s "constant"
  let coeff := witness s "coefficient"
  let secrets := [1,2].map fun i => (secret + coeff * i) % s.q
  let keys := secrets.map (s.power s.g)
  let electionKey := s.power s.g secret
  let columns := (Array.range 8).map (fun j => makeColumn s ballots j electionKey secrets)
  let cpu ← cpuNanos
  let t ← IO.monoNanosNow
  let weights := s.weights [1,2]
  for j in [0:8] do
    unless checkColumn s ballots j keys weights columns[j]! do throw (IO.userError "recount mismatch")
  let elapsed := (← IO.monoNanosNow) - t
  let spent := (← cpuNanos) - cpu
  let col := columns[0]!
  let some sh := col.shares.head? | throw (IO.userError "fixture shape")
  let altered := {sh with proof := {sh.proof with v := (sh.proof.v + 1) % s.q}}
  if checkColumn s ballots 0 keys weights {col with claim := col.claim + 1} ||
     checkColumn s ballots 0 keys weights {col with shares := altered :: col.shares.tail} ||
     checkColumn s ballots 1 keys weights col ||
     checkColumn s ballots 0 keys weights {col with cells := col.cells.pop} then
    throw (IO.userError "altered recount accepted")
  IO.println s!"{name} {ballots} ballots, 4 contests, totals {columns.map (·.claim)}, wall {elapsed} ns, CPU {spent} ns"

def dispatch (args : List String) : IO Unit := do
  let [suite, n] := args | throw (IO.userError "expected int4096/p384 and 1024/4096")
  let some ballots := n.toNat? | throw (IO.userError "bad turnout")
  unless [1024,4096].contains ballots do throw (IO.userError "bad turnout")
  match suite with
  | "int4096" => run suite int4096 ballots
  | "p384" => run suite curve ballots
  | _ => throw (IO.userError "bad suite")
end PairedRecount

def main := PairedRecount.dispatch
