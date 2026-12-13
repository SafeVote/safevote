import SafeVote.Format2.Ceremony
import SafeVote.Format2.CurveCommit
import SafeVote.Format2.CurveFinal
import SafeVote.Format2.CurveKeys

/-! Public §9.2 replay for the pinned P-384 draft definition. Each
    commitment contributes its signed coefficient vector, each ordered
    share contributes its signed ID, and every final must agree with the
    record and keys derived from those preceding rows. -/
namespace SafeVote.Format2.CurveCeremony
open Profile

structure Result where
  guardianRecord : Digest
  digest : Digest
  joint : Bytes
  shares : List Bytes
  entries : List Bytes

structure Sections where
  commits : Ceremony.Rows
  deliveries : Ceremony.Rows
  finals : Ceremony.Rows

/-- The host supplies entries and bodies in log order; the authenticated
    roster fixes all three section boundaries. -/
def sections (n : Nat) (rows : List RollPrefix.Row) (bodies : List Bytes) : Sections :=
  let paired := (rows.take (n * (n+1))).zip bodies
  let (commits,rest) := paired.splitAt n
  let (deliveries,finals) := rest.splitAt (n * (n-1))
  ⟨commits,deliveries,finals⟩

private def phase (indices : List ι) (rows : Ceremony.Rows) (check : ι → LogEntry → Bytes → Check α) :
    Check (List α) := do
  require (indices.length == rows.length) "ceremony.incomplete"
  (indices.zip rows).mapM fun (i,row,body) => do
    require row.replacement.isNone "encoding.shape"
    let e ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ row.raw
    check i e body

def commitments (pin : Digest) (a : Authorities.Block) (rows : Ceremony.Rows) :=
  phase (List.range' 1 a.guardians.length) rows fun i entry body => do
    let c ← CurveCommit.verify 1 pin a i.toUInt64 ⟨entry,body⟩
    return (entry.id,c.row.body.commitments)

def deliveries (pin : Digest) (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (rows : Ceremony.Rows) :=
  phase (CeremonyPairs.pairs a.guardians.length) rows fun (i,j) entry body => do
    let _ ← CeremonyShare.verifyWithSuite .p384 1 pin a valid i.toUInt64 j.toUInt64 ⟨entry,body⟩
    return entry.id

def finals (hd : Digest) (a : Authorities.Block) (record : Digest) (joint : Bytes)
    (shares : List Bytes) (rows : Ceremony.Rows) :=
  phase (List.range' 1 a.guardians.length) rows fun i entry body => do
    let _ ← CeremonyFinal.verifyCurve 1 hd a i.toUInt64 record joint shares ⟨entry,body⟩
    return entry.id

private def witness (op : Check α) : Check {v // op = .ok v} :=
  match op with
  | .error why => .error why
  | .ok v => .ok ⟨v,rfl⟩

variable {pin : Digest} {raw : Bytes}

/-- The hash inputs, raw prefix and keys of an accepted replay came from
    the three checked sections of this definition, in their prescribed order. -/
def Accepted (d : Definition.CurveDraft pin raw) (budget : Ceremony.Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) (r : Result) : Prop :=
  let a := d.election.authorities
  let n := a.guardians.length
  let count := n * (n+1)
  let hd := ElectionContext.definitionFor .p384 pin
  let parts := sections n rows bodies
  Ceremony.within n a.threshold budget = true ∧
    (rows.take count).length = count ∧ bodies.length = count ∧
    ∃ (valid : Authorities.validate a = .ok ()) (cs : List (Digest × List Bytes)) (ss fs : List Digest)
      (keys : CurveKeys.Derived n.toUInt64 a.threshold budget.maxCells (cs.map Prod.snd)),
      commitments pin a parts.commits = .ok cs ∧
      CurveKeys.derive n.toUInt64 a.threshold budget.maxCells (cs.map Prod.snd) = .ok keys ∧
      deliveries pin a valid parts.deliveries = .ok ss ∧
      r.guardianRecord = Ceremony.record hd (cs.map Prod.fst) ss ∧
      finals hd a r.guardianRecord keys.joint keys.shares parts.finals = .ok fs ∧
      r.digest = Ceremony.ceremonyHash hd (cs.map Prod.fst) ss fs ∧
      r.joint = keys.joint ∧ r.shares = keys.shares ∧ r.entries = (rows.take count).map RollPrefix.Row.raw

private def checked (d : Definition.CurveDraft pin raw) (budget : Ceremony.Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) :
    Check {r // Accepted d budget rows bodies r} := do
  let a := d.election.authorities
  let n := a.guardians.length
  let count := n * (n+1)
  if room : Ceremony.within n a.threshold budget then
    if sizes : (rows.take count).length = count ∧ (bodies.take (count+1)).length = count then
      let ⟨(),valid⟩ ← witness (Authorities.validate a)
      let hd := ElectionContext.definitionFor .p384 pin
      let parts := sections n rows bodies
      let ⟨cs,verifiedCommits⟩ ← witness (commitments pin a parts.commits)
      let ⟨keys,derived⟩ ← witness (CurveKeys.derive n.toUInt64 a.threshold budget.maxCells (cs.map Prod.snd))
      let ⟨ss,verifiedShares⟩ ← witness (deliveries pin a valid parts.deliveries)
      let record := Ceremony.record hd (cs.map Prod.fst) ss
      let ⟨fs,verifiedFinals⟩ ← witness (finals hd a record keys.joint keys.shares parts.finals)
      have allBodies : bodies.length = count := by
        have limited := sizes.2
        rw [List.length_take] at limited
        omega
      return ⟨⟨record,Ceremony.ceremonyHash hd (cs.map Prod.fst) ss fs,keys.joint,keys.shares,
        (rows.take count).map RollPrefix.Row.raw⟩,
        room,sizes.1,allBodies,valid,cs,ss,fs,keys,verifiedCommits,derived,verifiedShares,rfl,
        verifiedFinals,rfl,rfl,rfl,rfl⟩
    throw "ceremony.incomplete"
  throw "limits.exceeded"

/-- Consume the ceremony prefix of the log and exactly its detached bodies. -/
def replay (d : Definition.CurveDraft pin raw) (budget : Ceremony.Budget)
    (rows : List RollPrefix.Row) (bodies : List Bytes) : Check Result :=
  Subtype.val <$> checked d budget rows bodies

theorem replay_ok {d : Definition.CurveDraft pin raw} {budget rows bodies r}
    (ok : replay d budget rows bodies = .ok r) : Accepted d budget rows bodies r := by
  unfold replay at ok
  cases h : checked d budget rows bodies with
  | error => rw [h] at ok; cases ok
  | ok v => rw [h] at ok; cases ok; exact v.property

end SafeVote.Format2.CurveCeremony
