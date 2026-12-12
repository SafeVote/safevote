import SafeVote.Format2.CurveJoint
import SafeVote.Format2.CurveSeal

/-! P-384 ballot-part known answers from the independent OpenSSL fixture generator.
    The reference and joint-scalar verifiers must give the same registered answer. -/

open SafeVote SafeVote.Format2 SafeVote.Cbor

private def digest (b : ByteArray) : Digest := ⟨Profile.sha b, Log.sha_size b⟩

private def hex (s : String) : IO ByteArray := do
  let some bytes := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid fixture hex")
  return bytes

private def fixtureDigest (s : String) : IO Digest := do
  let b ← hex s
  if h : b.size = 32 then return ⟨b,h⟩ else throw (IO.userError "invalid fixture digest")

private def seed (name label : String) : Nonce.Seed :=
  let s := digest ("curve-part-test/" ++ name ++ "/" ++ label).toUTF8
  ⟨s.val, s.property⟩

private def budget := ContestRandomness.profileBudget

private structure VectorCase where
  name : String
  shape : ContestShape
  key : ByteArray
  ballot : Digest
  expected : Digest
  raw : ByteArray

private def vectorCase (line : String) : IO VectorCase := do
  let [name, id, cols, bound, limit, ranked, key, ballot, expected, raw] := line.splitOn " "
    | throw (IO.userError "invalid fixture row")
  let some columns := cols.toNat? | throw (IO.userError "invalid fixture columns")
  let some bound := bound.toNat? | throw (IO.userError "invalid fixture bound")
  let some limit := limit.toNat? | throw (IO.userError "invalid fixture limit")
  let id : Token ← if h : isToken id then pure ⟨id,h⟩ else throw (IO.userError "invalid contest id")
  let shape : ContestShape := ⟨id, columns, bound, limit, ranked == "1", 0⟩
  return ⟨name, shape, ← hex key, ← fixtureDigest ballot, ← fixtureDigest expected, ← hex raw⟩

private def answer (caseName wanted : String) (result : Profile.Check α) : IO Unit := do
  let actual := match result with | .ok _ => "ok" | .error code => code
  unless actual == wanted do throw (IO.userError s!"{caseName}: expected {wanted}, got {actual}")

private def checkBoth (v : VectorCase) (label wanted : String) : IO Unit := do
  answer (v.name ++ "/reference/" ++ label) wanted
    (CurveParts.verify v.shape budget v.ballot v.key v.expected v.raw)
  answer (v.name ++ "/joint/" ++ label) wanted
    (CurveJoint.verify v.shape budget v.ballot v.key v.expected v.raw)

private def rebound (v : VectorCase) (raw : ByteArray) : VectorCase :=
  {v with raw, expected := digest raw}

-- Mark vectors from generate-curve-parts.ts, in signed option order.
private def samples : List (String × List Nat) :=
  [("binary-limited", [0,1,0]), ("binary-threshold", [1,0]), ("binary-above", [0,1]),
   ("weighted-limited", [2,0,1]), ("weighted-threshold", [2,3]), ("ranked", [2,0,1])]

private def controls (v : VectorCase) : IO Unit := do
  let prepare := CurveSeal.sealPart v.shape budget v.ballot v.key
  -- OpenSSL produced this SHA-256 reference using the same public ballot context
  -- with seed label "second-seed" and marks [1,0,0].
  let expected ← fixtureDigest "5e473e3608b07a141e65d7401d5dabbabbcb83b460243730462c80ceceeca8b0"
  let second := seed v.name "second-seed"
  let .ok raw := prepare second [1,0,0]
    | throw (IO.userError "honest second preparation failed")
  unless digest raw == expected do throw (IO.userError "second preparation missed the OpenSSL answer")
  let fresh := {v with raw, expected}
  checkBoth fresh "second seed and marks" "ok"
  let review := fun ballot saved marks =>
    CurveSeal.checkSelections v.shape budget ballot v.key saved marks raw
  answer "original selection" "ok" (review v.ballot second [1,0,0])
  answer "wrong seed" "selection-mismatch" (review v.ballot (seed v.name "seed") [1,0,0])
  answer "different valid marks" "selection-mismatch" (review v.ballot second [0,1,0])
  answer "different ballot context" "selection-mismatch" (review (digest v.ballot.val) second [1,0,0])
  answer "overvote at review" "invalid-preparation" (review v.ballot second [1,1,0])
  checkBoth {fresh with expected := v.expected} "another signed part reference" "ballot.part"
  checkBoth {fresh with ballot := digest v.ballot.val} "another ballot" "proof.selection"
  checkBoth (rebound fresh (raw.push 0)) "malformed CBOR" "encoding.trailing"
  let .ok (.array [id, .array (.array [.bytes alpha, beta] :: cs),
      .array (.array (.array [challenge, .bytes response] :: branches) :: proofs), limits, text]) :=
    Cbor.decode ⟨16, BallotPart.maxBytes⟩ raw | throw (IO.userError "unexpected fresh ballot shape")
  let body (a r : ByteArray) (lim : Value) := Cbor.encode (.array
    [id, .array (.array [.bytes a, beta] :: cs),
     .array (.array (.array [challenge, .bytes r] :: branches) :: proofs), lim, text])
  checkBoth (rebound fresh (body (alpha.set! 0 (alpha[0]! ^^^ 1)) response limits))
    "ciphertext with opposite point" "proof.selection"
  checkBoth (rebound fresh (body (Profile.zeros 49) response limits)) "identity alpha" "ballot.shape"
  checkBoth (rebound fresh (body alpha (response.extract 1 48) limits)) "short scalar" "suite.element"
  checkBoth (rebound fresh (body alpha (Profile.fixed 48 Sig.Ecdsa.P384.n) limits))
    "scalar equal to order" "suite.element"
  checkBoth (rebound fresh (body alpha (Profile.fixed 48 ((Profile.num response + 1) % Sig.Ecdsa.P384.n))
    limits)) "changed response" "proof.selection"
  checkBoth (rebound fresh (body alpha response (.array []))) "omitted limit" "ballot.shape"
  for marks in [[1,1,0], [0,2,0], [1,0]] do
    answer "invalid marks" "invalid-preparation" (prepare (seed v.name "seed") marks)
  for key in [Profile.zeros 49, v.key.extract 1 49] do
    answer "invalid joint key" "suite.element"
      (CurveSeal.sealPart v.shape budget v.ballot key (seed v.name "seed") [0,1,0])

def main : IO Unit := do
  let file ← IO.FS.readFile "tests/fixtures/curve-parts.txt"
  let vectors ← file.trimAscii.toString.splitOn "\n" |>.mapM vectorCase
  unless vectors.map (·.name) == samples.map Prod.fst do throw (IO.userError "changed fixture cases")
  for (v, (_, marks)) in vectors.zip samples do
    checkBoth v "independent OpenSSL reference" "ok"
    let sealed := CurveSeal.sealPart v.shape budget v.ballot v.key (seed v.name "seed") marks
    if v.shape.bound = 1 && !v.shape.ranked then
      let .ok raw := sealed | throw (IO.userError s!"{v.name}: sealing refused")
      unless raw == v.raw do throw (IO.userError s!"{v.name}: bytes differ from OpenSSL")
    else answer v.name "class.unsupported" sealed
    if v.name == "binary-limited" then controls v
  IO.println "P-384 sealing matched independent bytes and both verifiers agreed on valid and altered records."
