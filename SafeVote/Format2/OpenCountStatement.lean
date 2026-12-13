import SafeVote.Format2.OpenTotals

/-! Unsigned count-row fields for a verified unranked open contest (§10.2).
The caller checks the complete roster of opened units and the independent
sum count before requesting canvass approval. -/
namespace SafeVote.Format2.OpenCountStatement
open Profile Cbor CountRow

structure Unsigned where
  contest : Token
  totals : Items UInt64 1
  writeIns : Items (Text maxBytes × UInt64) 0
  prints : Items (Token × Field) 0

def Unsigned.fields (u : Unsigned) : List Value :=
  CountPath.openFields u.contest u.totals u.writeIns none u.prints

def Unsigned.attach (u : Unsigned) (signers : Items (UInt64 × Field) 1) : CountPath.OpenBody :=
  ⟨u.contest, u.totals, u.writeIns, none, u.prints, signers⟩

/-- Attaching any signer list leaves the exact proposed fields unchanged. -/
theorem Unsigned.attached_fields (u : Unsigned) (signers : Items (UInt64 × Field) 1) :
    CountPath.statement (.opened (u.attach signers)) = u.fields := rfl

private def countWord (n : Nat) : Check UInt64 := do
  require (n < 2^64) "encoding.shape"
  return n.toUInt64

private def named (p : String × Nat) : Check (Text maxBytes × UInt64) := do
  if h : isPlain p.1 = true ∧ p.1.utf8ByteSize ≤ maxBytes then
    return (⟨p.1,h⟩, ← countWord p.2)
  throw "encoding.shape"

def prepare (contest : Definition.Contest) (totals : OpenTotals.Totals)
    (prior : Sig.Keccak.Shake256) : Check Unsigned := do
  require contest.mixGroup?.isSome "class.unsupported"
  require (totals.columns.length == contest.shape.columns) "tally.totals"
  let columns ← totals.columns.mapM countWord
  let names ← totals.writes.mapM named
  require (Close.increasing (names.map (fun w => w.1.val.toUTF8))) "encoding.shape"
  let fingerprint := prior.finish 48
  if cs : 1 ≤ columns.length ∧ columns.length ≤ maxBytes then
    if ns : names.length ≤ maxBytes then
      if hs : fingerprint.size = 48 then
        let fp : Field := ⟨fingerprint, by rw [hs]; decide⟩
        let prints : Items (Token × Field) 0 := ⟨[(Token.of "shake256-48", fp)], by change 0 ≤ 1 ∧ 1 ≤ maxBytes; decide⟩
        return ⟨contest.shape.id,⟨columns,cs⟩,⟨names,Nat.zero_le _,ns⟩,prints⟩
  throw "limits.exceeded"

def encode (contest : Definition.Contest) (totals : OpenTotals.Totals)
    (prior : Sig.Keccak.Shake256) : Check Bytes := do
  let u ← prepare contest totals prior
  return Cbor.encode (.array u.fields)

end SafeVote.Format2.OpenCountStatement
