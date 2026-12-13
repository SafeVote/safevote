import SafeVote.Reconcile.ChannelTypes
import SafeVote.Reconcile.ChannelRule
import SafeVote.Reconcile.ChannelVectors
import SafeVote.Reconcile.HiddenStatement

/-! Public equations for the three close shapes and seven private origins. Eight source
    comparisons and four tally comparisons use one branch challenge. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile

private def sized (xs : List α) (n : Nat) : Bool :=
  (xs.take (n+1)).length == n

private def distinctAlphas (cells : List Cipher) : Bool :=
  let alphas := cells.map Cipher.a
  alphas.eraseDups.length == alphas.length

def statements (closed : Close) (totals : List Cipher) : Except String (List (List Hidden.Equation)) := do
  let book := closed.catalogue
  require (book.rotation < 5 && sized book.references shapes.length &&
    book.references.all (sized · 8) && sized book.vectors 7 && book.vectors.all (sized · 4) &&
    sized closed.sources 8 && sized totals 4) "private.shape"
  let outputs := closed.sources ++ totals
  let publicCells := book.references.flatten ++ book.vectors.flatten ++ outputs
  require (book.key != 1 && member book.key && publicCells.all Cipher.valid) "private.group"
  require (distinctAlphas publicCells) "private.nonce"
  let mut alternatives := #[]
  for ((sparse,rejected),reference) in shapes.zip book.references do
    for origin in [:origins] do
      let expected ← aggregate book.rotation sparse rejected (book.vectors.rotateRight origin)
      require (sized expected 4) "private.shape"
      let inputs := offsetLabel origin reference ++ expected
      let quotients := outputs.zipWith Hidden.quotient inputs
      require (quotients.all (fun ct => ct.a != 1) && distinctAlphas quotients) "private.nonce"
      alternatives := alternatives.push (quotients.map (fun ct => Hidden.Equation.mk book.key ct))
  return alternatives.toList

end SafeVote.Reconcile.ChannelProof
