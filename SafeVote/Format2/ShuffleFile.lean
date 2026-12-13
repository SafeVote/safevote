import SafeVote.Format2.ShuffleTransport

/-! Read one committed integer shuffle proof without joining the encoded
    chunks. Field assembly retains the decoded body and at most one unfinished
    field. Scalar and subgroup checks start only after the root and EOF check. -/
namespace SafeVote.Format2.ShuffleFile
open Profile ShuffleTransport

private structure Fields where
  reversed : List Bytes := []
  partialField : Bytes := .empty

private def Fields.push (s : Fields) (piece : Bytes) (last : Bool) : Fields :=
  let field := if s.partialField.isEmpty then piece else s.partialField ++ piece
  if last then ⟨field :: s.reversed, .empty⟩ else ⟨s.reversed, field⟩

private def Fields.body (s : Fields) (n w : Nat) : Check ShuffleProof.Body := do
  require s.partialField.isEmpty "proof.shuffle"
  let (permutation,rest) := s.reversed.reverse.splitAt n
  let (chain,rest) := rest.splitAt n
  let challenge :: sum :: product :: weighted :: rest := rest | throw "proof.shuffle"
  let (columns,rest) := rest.splitAt w
  let (links,permuted) := rest.splitAt n
  return ⟨permutation,chain,challenge,sum,product,weighted,columns,links,permuted⟩

private structure Cursor where
  index : Nat := 0
  fields : Fields := {}

private def readLeaf [Monad m] (n w : Nat) (next : m (Option Chunk)) :
    StateT Cursor (ExceptT String m) Bytes := do
  let some chunk ← liftM next | throw "invalid-wire"
  let state ← get
  let digest ← ofExcept (digestAt n w state.index chunk)
  let fields := foldPayloads n w state.index chunk.bytes state.fields Fields.push
  set (Cursor.mk (state.index+1) fields)
  return digest

private def checked (n w : Nat) (positive : 0 < n ∧ 0 < w) (b : ShuffleProof.Body) :
    Check {b : ShuffleProof.Body // ShuffleProof.Valid n w b} := do
  if counts : b.permutation.length = n ∧ b.chain.length = n ∧ b.columns.length = w ∧
      b.links.length = n ∧ b.permuted.length = n then
    let scalars := [[b.challenge,b.sum,b.product,b.weighted], b.columns, b.links, b.permuted]
    if sc : scalars.all (fun xs => xs.all (fun x => x.size == 32 && num x < q)) then
      if pts : [b.permutation,b.chain].all (fun xs => xs.all
          (fun x => x.size == 512 && PublicProof.publicMember (num x))) then
        return ⟨b, ⟨positive, counts, by
          intro xs mem x hx
          simpa [PublicProof.publicMember] using List.all_eq_true.mp (List.all_eq_true.mp pts xs mem) x hx,
          by
            intro xs mem x hx
            simpa using List.all_eq_true.mp (List.all_eq_true.mp sc xs mem) x hx⟩⟩
  throw "proof.shuffle"

/-- Decode all nine fields, checking the same integer ranges and subgroup
    membership as ShuffleProof.read. The returned certificate is for these
    dimensions and these exact decoded point and scalar values. -/
def readChecked [Monad m] (n w : Nat) (expectedRoot : Digest) (next : m (Option Chunk)) :
    ExceptT String m {b : ShuffleProof.Body // ShuffleProof.Valid n w b} := do
  if positive : 0 < n ∧ 0 < w then
    unless n ≤ 50000 && w ≤ 256 do throw "limits.exceeded"
    let count := chunkCount (ShuffleCapacity.proofBytes n w)
    let ((_, root), state) ← (Log.Stream.roots (readLeaf n w next) 0 count).run {}
    if (← ExceptT.lift next).isSome then throw "invalid-wire"
    unless root == expectedRoot.val do throw "row.body-digest"
    let body ← ofExcept (state.fields.body n w)
    ofExcept (checked n w positive body)
  else throw "invalid-arguments"

def read [Monad m] (n w : Nat) (expectedRoot : Digest) (next : m (Option Chunk)) :
    ExceptT String m ShuffleProof.Body :=
  Subtype.val <$> readChecked n w expectedRoot next

end SafeVote.Format2.ShuffleFile
