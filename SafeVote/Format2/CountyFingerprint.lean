import SafeVote.Format2.CountyStages

/-! Fingerprint the county tally's detached files in signed row order.
The stage verifier consumes mix chunks directly. Guardian factor chunks are
read again in guardian order against the digests in the signed headers. -/
namespace SafeVote.Format2.CountyFingerprint
open Profile

private abbrev Sponge := Sig.Keccak.Shake256
private structure Cursor where
  hash : Sponge
  nextStage : Nat

/-- The verifier reads a stage's complete output before its proof. Its first
    output pull is therefore the point to insert the signed header. All reads
    occur after the county verifier has authenticated the suffix layout. -/
private def source [Monad m] (log : TallyLog.Input) (stage : Nat) (file : MixReplay.Source m) :
    MixReplay.Source (StateT Cursor m) where
  output := fun cursor => do
    let cursor := if cursor.nextStage == stage then
      let headers := if stage == 0 then log.rows.take 2 else (log.rows[stage+1]?).toList
      ⟨headers.foldl TallyLog.advance cursor.hash,stage+1⟩
      else cursor
    let raw ← file.output
    let some bytes := raw | return (none,cursor)
    -- Leave oversize input to the verifier's existing refusal before hashing it.
    let h := if bytes.size ≤ BallotPart.maxBytes then cursor.hash.update bytes else cursor.hash
    return (some bytes,{cursor with hash := h})
  proof := fun cursor => do
    let some chunk ← file.proof | return (none,cursor)
    let h := if chunk.bytes.size ≤ ShuffleTransport.chunkBytes then cursor.hash.update chunk.bytes
      else cursor.hash
    return (some chunk,{cursor with hash := h})

variable {pin code : Digest}

def verifyFrom [Monad m] (closed : TallyWire.Closed Definition.openPreviewCaps pin code)
    (log : TallyLog.Input) (chunkRows : Nat) (files : Nat → MixReplay.Source m) :
    ExceptT String m (CountyStages.Checked closed log chunkRows × Sig.Keccak.Shake256) := do
  let (result, cursor) ← ExceptT.lift <| (CountyStages.verifyFrom closed log chunkRows
    (fun i => source log i (files i))).run.run ⟨TallyLog.start closed.verified,0⟩
  return (← ofExcept result,cursor.hash)

private def opening [Monad m] (initial : Sponge) (row : TallyLog.Row) (header : OpenRow.Body)
    (next : m (Option Bytes)) : ExceptT String m Sponge := do
  unless OpenRow.codec.encode header == row.body do throw "row.body-digest"
  let mut hash := TallyLog.advance initial row
  for digest in header.chunks.val do
    let some raw ← ExceptT.lift next | throw "row.missing"
    if raw.size > BallotPart.maxBytes then throw "row.oversize"
    unless sha raw == digest.val do throw "row.body-digest"
    hash := hash.update raw
  if (← ExceptT.lift next).isSome then throw "invalid-wire"
  return hash

/-- Continue through the two guardian files and the ballot reports. The last
    open count signs this fingerprint, so its own entry and body come later. -/
def finish [Monad m] {closed : TallyWire.Closed Definition.openPreviewCaps pin code}
    {log : TallyLog.Input} {chunkRows : Nat} (stages : CountyStages.Checked closed log chunkRows)
    (prior : Sig.Keccak.Shake256) (headers : List OpenRow.Body) (files : Nat → m (Option Bytes)) :
    ExceptT String m Sig.Keccak.Shake256 := do
  let [first,second] := headers | throw "tally.quorum"
  let a :: b :: remaining := log.rows.drop 3 | throw "tally.rows"
  let hash ← opening prior a first (files 0)
  let hash ← opening hash b second (files 1)
  return (remaining.take stages.ranges.length).foldl TallyLog.advance hash

end SafeVote.Format2.CountyFingerprint
