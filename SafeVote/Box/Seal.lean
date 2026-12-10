import SafeVote.Box.Stream

/-! Deterministic preparation of an unsigned `sv-box-1` ballot for research and
rehearsal. The host supplies fresh, independent uniform nonzero scalars below
`q` for each draft. It keeps the nonces only to open a discarded draft, and
must never sign a draft it has opened. Range checks cannot establish freshness
or independence. Lean's Nat operations are variable-time and provide no
guarantee of erasure. This module has no access to signing keys or I/O. -/

namespace SafeVote.Box.Seal
open Lean SafeVote.Profile SafeVote.Wire.ProfileWire

/-- The four draws used by the real and simulated branches of one bit proof. -/
structure SelectionCoins where
  nonce : Nat
  witness : Nat
  simulated : Response

/-- One set of draws per choice, including the implicit blank, then a fresh witness. -/
structure ContestCoins where
  selections : List SelectionCoins
  witness : Nat

/-- Prepare the selections, starting at the given zero-based index. -/
def selectionsUsing (key : Nat) (ops : Bases key) (scope : Bytes) (mark index : Nat) :
    List SelectionCoins → Check (List Ballot)
  | [] => pure []
  | coin :: rest => do
    require (0 < coin.simulated.c && 0 < coin.simulated.v) "invalid-randomness"
    let bit ← prepareUsing (hash "selection" (scope ++ word index)) key ops (mark == index)
      coin.nonce coin.witness coin.simulated
    return bit :: (← selectionsUsing key ops scope mark (index + 1) rest)

def selections (key : Nat) := selectionsUsing key (.standard key)

/-- Prove that the product encrypts one, with the sum of the encryption nonces. -/
def contestResponseUsing (key : Nat) (ops : Bases key) (statement : Bytes) (nonce witness : Nat) : Response :=
  let commitment := point (ops.generator witness) ++ point (ops.election witness)
  let c := num (hash "one" (statement ++ commitment)) % q
  ⟨c, (witness + q - c * nonce % q) % q⟩

def contestResponse (key : Nat) := contestResponseUsing key (.standard key)

/-- Seal one contest with the scope and width from its checked election. -/
def contestUsing (key : Nat) (ops : Bases key) (scope : Bytes) (width mark : Nat) (coins : ContestCoins) :
    Check Json := do
  require (mark < width) "missing-choice"
  require (coins.selections.length == width && 0 < coins.witness && coins.witness < q)
    "invalid-randomness"
  let bits ← selectionsUsing key ops scope mark 0 coins.selections
  let encoded := Json.arr (bits.map ballotJson).toArray
  let statement := scope ++ digest "vector" encoded
  let proof := contestResponseUsing key ops statement (coins.selections.map (·.nonce)).sum coins.witness
  return .arr #[encoded, responseJson proof]

def contest (key : Nat) := contestUsing key (.standard key)

/-- Build the body that the voter signs, for an election checked by `Box.election`.
    Marks are zero-based choice indices. The last choice in each contest is blank.
    Only the public body leaves this function. -/
def bodyUsing (e : Election) (ops : Bases e.key) (voter : Bytes) (revision : Nat) (marks : List Nat)
    (coins : List ContestCoins) : Check Json := do
  require (rsaKey voter && 0 < revision && revision < 2^32) "invalid-ballot-shape"
  require (marks.length == e.widths.length) "missing-choice"
  require (coins.length == e.widths.length) "invalid-randomness"
  let prefixBytes := e.pin ++ voter ++ word revision
  let mut races := #[]
  for width in e.widths, mark in marks, draws in coins, i in [:e.widths.length] do
    races := races.push (← contestUsing e.key ops (prefixBytes ++ word i) width mark draws)
  return .arr #[hex voter, .str (toString revision), .arr races]

def body (e : Election) := bodyUsing e (.standard e.key)

/-- Read the host's draws in contest order. Four per encrypted selection,
    followed by one per contest. Neither short input nor spare draws are valid. -/
private def unpack (widths : List Nat) (draws : List Nat) : Check (List ContestCoins) := do
  let mut rest := draws
  let mut contests := #[]
  for width in widths do
    let mut bits := #[]
    for _ in [:width] do
      let nonce :: witness :: c :: v :: tail := rest | throw "invalid-randomness"
      bits := bits.push (SelectionCoins.mk nonce witness ⟨c, v⟩)
      rest := tail
    let witness :: tail := rest | throw "invalid-randomness"
    contests := contests.push (ContestCoins.mk bits.toList witness)
    rest := tail
  require rest.isEmpty "invalid-randomness"
  return contests.toList

/-- In-memory sealing boundary. Check the election against its pin before using
    any of its parameters. Only the unsigned public ballot or an error code
    crosses back to the host. Never forward this request to a service. -/
def requestUsing (init : (key : Nat) → Bases key) (input : Bytes) : Check Json := do
  let .arr #[.str "safevote-1", .str "box-seal", trust, .arr #[voter, rev, choices, draws]] ←
    parse input | throw "invalid-wire"
  let e ← fromTrust trust
  let marks ← Wire.items choices 16 uint
  let coins ← Wire.items draws (4 * 128 + 16) fun j => return num (← Wire.hex32 j)
  let unsigned ← bodyUsing e (init e.key) (← rsa voter) (← uint rev) marks (← unpack e.widths coins)
  return Json.mkObj [("check", .str "box-seal"), ("electionPin", hex e.pin), ("body", unsigned)]

def request := requestUsing Bases.standard

theorem requestUsing_eq (init : (key : Nat) → Bases key) : requestUsing init = request := by
  have same : init = Bases.standard := funext fun k => (init k).eq_standard
  rw [same]
  rfl

/-- Private in-memory operation. The public evidence verifier never dispatches here. -/
@[export safevote_lean_seal_v1]
def sealResponse (input : ByteArray) : String := Wire.render (request input)

/-- Check the actual unsigned body, including its voter, revision and proofs.
    Both pre-signing inspection and challenge enter through this function. -/
def checkedVotes (e : Election) (body : Json) : Check (List Cipher) := do
  let .arr #[voter, revision, .arr cs] := body | throw "invalid-ballot-shape"
  let key ← rsa voter
  require (rsaKey key) "invalid-election-keys"
  checkContests e key (← uint revision) cs

/-- Check a draft before it is signed. The private request contains the public
    election and unsigned body only, never the opening nonces or selected marks.
    Return just the verified ciphertexts in contest and selection order. -/
def checkBodyRequest (input : Bytes) : Check Json := do
  let .arr #[.str "safevote-1", .str "box-check-body", trust, body] ←
    parse input | throw "invalid-wire"
  let e ← fromTrust trust
  let votes ← checkedVotes e body
  let ciphertexts := votes.map fun ct => Json.arr #[groupJson ct.a, groupJson ct.b]
  return Json.mkObj [("check", .str "box-check-body"), ("electionPin", hex e.pin),
    ("ciphertexts", toJson ciphertexts)]

@[export safevote_lean_check_body_v1]
def checkBodyResponse (input : ByteArray) : String := Wire.render (checkBodyRequest input)

/-- Open a discarded draft locally. Recheck all proofs, require exactly one
    in-range mark and one nonce per selection for each declared contest, then
    compare the ciphertexts with the encryptions of the claimed choices. -/
def challenge (e : Election) (body : Json) (marks : List Nat) (openings : List (List Nat)) :
    Check Unit := do
  let votes ← checkedVotes e body
  require (marks.length == e.widths.length && openings.map List.length == e.widths)
    "opening-mismatch"
  let rows := marks.zip openings
  require (rows.all fun row => row.1 < row.2.length) "opening-mismatch"
  require (openings.flatten.all fun nonce => 0 < nonce && nonce < q) "opening-mismatch"
  let expected := rows.flatMap fun (mark, nonces) =>
    nonces.zipIdx.map fun (nonce, index) => encryption e.key nonce (mark == index)
  require (decide (votes = expected)) "opening-mismatch"

/-- Only the verdict and election pin leave the private challenge operation. -/
def challengeRequest (input : Bytes) : Check Json := do
  let .arr #[.str "safevote-1", .str "box-challenge", trust, .arr #[body, marks, openings]] ←
    parse input | throw "invalid-wire"
  let e ← fromTrust trust
  let chosen ← Wire.items marks 16 uint
  let rows ← Wire.items openings 16 fun row =>
    Wire.items row 32 fun nonce => return num (← Wire.hex32 nonce)
  challenge e body chosen rows
  return Json.mkObj [("check", .str "box-challenge"), ("electionPin", hex e.pin)]

@[export safevote_lean_challenge_v1]
def challengeResponse (input : ByteArray) : String := Wire.render (challengeRequest input)

end SafeVote.Box.Seal
