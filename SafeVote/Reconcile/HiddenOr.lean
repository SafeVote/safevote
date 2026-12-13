import SafeVote.Profile.Crypto

/-! Public checks for the bounded integer private-tally research profile.
    Each alternative is a conjunction of equal-discrete-log equations. Its
    single scalar challenge is shared by all those equations. -/
namespace SafeVote.Reconcile.Hidden
open Profile

/-- The same exponent relates both ordered pairs of bases and public values:
    pair.a = g^r and pair.b = key^r. Each equation has its own exponent. -/
structure Equation where
  key : Nat
  pair : Cipher
  deriving DecidableEq

structure Branch where
  challenge : Nat
  values : List Nat
  deriving DecidableEq

private def maxAlternatives := 24
private def maxEquations := 3

private def nonemptyBounded (xs : List α) (limit : Nat) : Bool :=
  !xs.isEmpty && (xs.take (limit+1)).length ≤ limit

def validStatements (alternatives : List (List Equation)) : Bool :=
  nonemptyBounded alternatives maxAlternatives &&
  alternatives.all (fun es => nonemptyBounded es maxEquations) &&
  alternatives.all (fun es => es.all (fun e =>
    e.key != 1 && member e.key && member e.pair.a && member e.pair.b))

private def counted {α : Type} (encode : α → Bytes) (xs : List α) : Bytes :=
  word xs.length ++ join (xs.map encode)

/-- All counts and the context length are unsigned 32-bit big-endian. Each
    public equation occupies three 512-byte points. A reconstructed commitment
    is the 1,024 bytes U || V in the same branch and equation position. -/
def challenge (context : Bytes) (alternatives : List (List Equation))
    (commitments : List (List Bytes)) : Nat :=
  let statements := counted (counted (fun e => point e.key ++ e.pair.bytes)) alternatives
  let pairs := counted (counted id) commitments
  num (sha (join ["sv2/reconcile-hidden-or/v1".toUTF8.push 0, word context.size, context,
    statements, pairs])) % q

/-- Requires matching dimensions, which verifyOr checks before reconstruction. -/
def reconstruct (eqs : List Equation) (branch : Branch) : List Bytes :=
  eqs.zipWith (fun e v =>
    Profile.commitments g e.key e.pair.a e.pair.b ⟨branch.challenge,v⟩) branch.values

private def validBranches (alternatives : List (List Equation)) (proof : List Branch) : Bool :=
  (proof.take (maxAlternatives+1)).length == alternatives.length &&
    (alternatives.zip proof).all fun (es,b) =>
      (b.values.take (maxEquations+1)).length == es.length &&
      b.challenge < q && b.values.all (· < q)

/-- Verify a nonempty disjunction. Identity public values allow ciphertext
    quotients with zero witness. The key itself must be a nonidentity member. -/
def verifyOr (context : Bytes) (alternatives : List (List Equation)) (proof : List Branch) : Bool :=
  context.size < 2^32 && validStatements alternatives && validBranches alternatives proof &&
    (proof.map Branch.challenge).sum % q ==
      challenge context alternatives (alternatives.zipWith reconstruct proof)

end SafeVote.Reconcile.Hidden
