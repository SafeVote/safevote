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
/-- Each proof domain fixes its own equation limit and blinder block size. -/
inductive OrProfile where
  | selection
  | wide

def OrProfile.maxEquations : OrProfile → Nat
  | .selection => 3
  | .wide => 12

private def OrProfile.domain : OrProfile → String
  | .selection => "sv2/reconcile-hidden-or/v1"
  | .wide => "sv2/reconcile-hidden-wide-or/v1"

private def nonemptyBounded (xs : List α) (limit : Nat) : Bool :=
  !xs.isEmpty && (xs.take (limit+1)).length ≤ limit

def validFor (profile : OrProfile) (alternatives : List (List Equation)) : Bool :=
  nonemptyBounded alternatives maxAlternatives &&
  alternatives.all (fun es => nonemptyBounded es profile.maxEquations) &&
  alternatives.all (fun es => es.all (fun e =>
    e.key != 1 && member e.key && member e.pair.a && member e.pair.b))

def validStatements := validFor .selection

private def counted {α : Type} (encode : α → Bytes) (xs : List α) : Bytes :=
  word xs.length ++ join (xs.map encode)

/-- All counts and the context length are unsigned 32-bit big-endian. Each
    public equation occupies three 512-byte points. A reconstructed commitment
    is the 1,024 bytes U || V in the same branch and equation position. -/
def challengeFor (profile : OrProfile) (context : Bytes) (alternatives : List (List Equation))
    (commitments : List (List Bytes)) : Nat :=
  let statements := counted (counted (fun e => point e.key ++ e.pair.bytes)) alternatives
  let pairs := counted (counted id) commitments
  num (sha (join [profile.domain.toUTF8.push 0, word context.size, context,
    statements, pairs])) % q

def challenge := challengeFor .selection

/-- Requires matching dimensions, which verifyOr checks before reconstruction. -/
def reconstruct (eqs : List Equation) (branch : Branch) : List Bytes :=
  eqs.zipWith (fun e v =>
    Profile.commitments g e.key e.pair.a e.pair.b ⟨branch.challenge,v⟩) branch.values

private def validBranches (profile : OrProfile) (alternatives : List (List Equation)) (proof : List Branch) : Bool :=
  (proof.take (maxAlternatives+1)).length == alternatives.length &&
    (alternatives.zip proof).all fun (es,b) =>
      (b.values.take (profile.maxEquations+1)).length == es.length &&
      b.challenge < q && b.values.all (· < q)

/-- Verify a nonempty disjunction. Identity public values allow ciphertext
    quotients with zero witness. The key itself must be a nonidentity member. -/
def verifyFor (profile : OrProfile) (context : Bytes) (alternatives : List (List Equation))
    (proof : List Branch) : Bool :=
  context.size < 2^32 && validFor profile alternatives && validBranches profile alternatives proof &&
    (proof.map Branch.challenge).sum % q ==
      challengeFor profile context alternatives (alternatives.zipWith reconstruct proof)

def verifyOr := verifyFor .selection

/-- Encrypted-source and encrypted-aggregate research profile: up to twelve
    equations per branch under a separate Fiat–Shamir domain. -/
def verifyWide := verifyFor .wide

end SafeVote.Reconcile.Hidden
