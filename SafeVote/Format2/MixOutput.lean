import SafeVote.Format2.MixRow
import SafeVote.Format2.ShuffleTranscript

/-! Read a mix stage's published output matrix in signed digest order. -/
namespace SafeVote.Format2.MixOutput
open Profile

/-- The caller authenticates the dimensions and digests, and bounds each source
read to `BallotPart.maxBytes` before allocating. The reader retains the decoded
matrix. Each source buffer and intermediate CBOR tree can be released after
its chunk. -/
def readChunks [Monad m] (n w : Nat) (digests : List Digest) (next : m (Option Bytes)) :
    ExceptT String m (Array (Array WriteInOpening.Row)) := do
  if n == 0 || w == 0 then throw "tally.input"
  if n > 50000 || w > 256 then throw "limits.exceeded"
  let mut result := #[]
  let mut count := 0
  for digest in digests do
    if count == n then throw "tally.input"
    let some raw ← ExceptT.lift next | throw "row.missing"
    let decoded ← ofExcept (MixRow.outputChunk w (n - count) digest raw)
    count := count + decoded.size
    result := result.push decoded
  if count != n then throw "tally.input"
  if (← ExceptT.lift next).isSome then throw "invalid-wire"
  return result

def rows (chunks : Array (Array WriteInOpening.Row)) : ShuffleTranscript.Rows :=
  chunks.toList.flatMap fun chunk => chunk.toList.map Array.toList

def read [Monad m] (n w : Nat) (digests : List Digest) (next : m (Option Bytes)) :
    ExceptT String m ShuffleTranscript.Rows :=
  rows <$> readChunks n w digests next

end SafeVote.Format2.MixOutput
