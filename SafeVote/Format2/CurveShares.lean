import SafeVote.Format2.CountRow
import SafeVote.Format2.SumShares
import SafeVote.Format2.CurveGuardianProof

/-! Verify one P-384 sum group's share proofs and threshold opening (§§3.3,
10.1). The caller supplies the authenticated share-key roster, contest and
canvass root, and derives the group size and encrypted columns from admissions. -/
namespace SafeVote.Format2.CurveShares
open Profile Cbor
open Sig.Ecdsa (Point)

private abbrev suite := P384.suite

/-- Both coordinates and both reconstructed points have the selected suite's
encoding, independent of the suite's scalar width. -/
def input (s : Profile.Suite G) (pos : SumShares.Scope) (key : Bytes) (ct : Cipher G)
    (factor rebuilt : Bytes) : Bytes :=
  "sv2/share".toUTF8.push 0 ++ encode (.array [.bytes pos.code.val, .bytes pos.root.val,
    .array [.text "sum", .text pos.contest.val, .uint pos.group, .uint pos.column],
    .uint pos.guardian, .bytes key, ContestProof.pair (s.encode ct.a) (s.encode ct.b),
    .bytes factor, ContestProof.pair (rebuilt.extract 0 s.eltBytes)
      (rebuilt.extract s.eltBytes rebuilt.size)])

theorem input_int (pos : SumShares.Scope) (key : Bytes) (ct : Profile.Cipher Nat)
    (factor rebuilt : Bytes) : input int4096 pos key ct factor rebuilt = pos.input key ct factor rebuilt := rfl

structure Factor where
  point : Point
  response : Response

def readFactor (raw : CountRow.Factor) : Option Factor := do
  guard (CurveGuardianProof.validScalar raw.2.1 && CurveGuardianProof.validScalar raw.2.2)
  let point ← P384.decode raw.1
  return ⟨point,SumShares.response raw⟩

abbrev Share := UInt64 × List Factor

def readShare (raw : CountRow.Share) : Option Share := do
  let factors ← raw.2.mapM readFactor
  return (raw.1,factors)

def challenge (pos : SumShares.Scope) (key : Point) (ct : Cipher Point) (f : Factor) : Nat :=
  let rebuilt := suite.commitments suite.g ct.a key f.point f.response
  suite.challenge (input suite pos (suite.encode key) ct (suite.encode f.point) rebuilt)

def proofChecks (code root : Digest) (id : Token) (index : UInt64) (keys : List Point)
    (columns : List (Cipher Point)) (s : Share) : Bool :=
  match keys[s.1.toNat - 1]? with
  | none => false
  | some key =>
    (columns.zip s.2).zipIdx.all fun ((ct,f),j) =>
      f.response.c == challenge ⟨code,root,id,index,j.toUInt64,s.1⟩ key ct f

def factorSets (ss : List Share) := ss.map fun s => s.2.map Factor.point

structure Checked (code root : Digest) (shape : ContestShape) (index : Nat) (keys : List Bytes)
    (threshold : Nat) (columns : List (Cipher Point)) (group : CountRow.Group) where
  position : index < 2^64 ∧ shape.columns < 2^64
  dimensions : 0 < group.group.ballots ∧ 0 < shape.columns ∧ columns.length = shape.columns
  quorum : 2 ≤ threshold ∧ threshold ≤ keys.length ∧ group.shares.length = threshold
  ordered : (SumShares.indices group.shares).Pairwise (· < ·)
  guardians : ∀ s ∈ group.shares, 1 ≤ s.1.toNat ∧ s.1.toNat ≤ keys.length ∧ s.2.length = shape.columns
  width : group.totals.length = shape.columns
  bounded : ∀ n ∈ group.totals, n < 2^64 ∧ n ≤ group.group.ballots * shape.bound
  limit : ContestRandomness.needsLimit shape = true → group.totals.sum ≤ group.group.ballots * shape.votesAllowed
  members : ∀ ct ∈ columns, suite.member ct.a = true ∧ suite.member ct.b = true
  roster : List Point
  decodedKeys : keys.mapM P384.decode = some roster
  factors : List Share
  decodedFactors : group.shares.mapM readShare = some factors
  proofs : ∀ s ∈ factors, proofChecks code root shape.id index.toUInt64 roster columns s = true
  combined : suite.columnsOK (group.group.ballots * shape.bound)
    (suite.weights (SumShares.indices group.shares)) columns (factorSets factors) group.totals = true

private def ensure (p : Prop) [Decidable p] (code : String) : Check (PLift p) :=
  if h : p then .ok ⟨h⟩ else .error code

def verify (code canvassRoot : Digest) (shape : ContestShape) (groupIndex : Nat) (shareKeys : List Bytes)
    (threshold : Nat) (columns : List (Cipher Point)) (group : CountRow.Group) :
    Check (Checked code canvassRoot shape groupIndex shareKeys threshold columns group) := do
  let position ← ensure (groupIndex < 2^64 ∧ shape.columns < 2^64) "encoding.shape"
  let dimensions ← ensure (0 < group.group.ballots ∧ 0 < shape.columns ∧ columns.length = shape.columns)
    "tally.group"
  let quorum ← ensure (2 ≤ threshold ∧ threshold ≤ shareKeys.length ∧ group.shares.length = threshold)
    "tally.quorum"
  let ordered ← ensure ((SumShares.indices group.shares).Pairwise (· < ·)) "tally.quorum"
  let guardians ← ensure (∀ s ∈ group.shares, 1 ≤ s.1.toNat ∧ s.1.toNat ≤ shareKeys.length ∧
    s.2.length = shape.columns) "tally.quorum"
  let width ← ensure (group.totals.length = shape.columns) "tally.combine"
  let bounded ← ensure (∀ n ∈ group.totals, n < 2^64 ∧ n ≤ group.group.ballots * shape.bound) "tally.range"
  let limit ← ensure (ContestRandomness.needsLimit shape = true →
    group.totals.sum ≤ group.group.ballots * shape.votesAllowed) "tally.range"
  let members ← ensure (∀ ct ∈ columns, suite.member ct.a = true ∧ suite.member ct.b = true) "suite.element"
  match keyCheck : shareKeys.mapM P384.decode with
  | none => throw "suite.element"
  | some keys =>
    match decoded : group.shares.mapM readShare with
    | none => throw "suite.element"
    | some factors =>
      let proofs ← ensure (∀ s ∈ factors,
        proofChecks code canvassRoot shape.id groupIndex.toUInt64 keys columns s = true) "proof.share"
      let combined ← ensure (suite.columnsOK (group.group.ballots * shape.bound)
        (suite.weights (SumShares.indices group.shares)) columns (factorSets factors) group.totals = true)
        "tally.combine"
      return ⟨position.down,dimensions.down,quorum.down,ordered.down,guardians.down,width.down,
        bounded.down,limit.down,members.down,keys,keyCheck,factors,decoded,proofs.down,combined.down⟩

/-- For each reported column the factors checked by the suite are the very
factors in that position of the decoded signed guardian rows, in quorum order. -/
theorem Checked.column {code root shape index keys threshold columns group}
    (ok : Checked code root shape index keys threshold columns group) {j : Nat} {ct : Cipher Point}
    {n : Nat} (atColumn : columns[j]? = some ct) (atTotal : group.totals[j]? = some n) :
    ∃ ds, (factorSets ok.factors).map (fun row => row[j]?) = ds.map some ∧
      suite.columnOK (group.group.ballots * shape.bound) (suite.weights (SumShares.indices group.shares))
        ct ds n = true :=
  Suite.columnsOK_column ok.combined atColumn atTotal

end SafeVote.Format2.CurveShares
