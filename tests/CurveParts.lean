import SafeVote.Format2.CurveParts

/-! Public P-384 Chapter 6 vectors. Rebind each modified CBOR body to its
    own digest so the assertion reaches the named shape or equation check. -/
open SafeVote SafeVote.Format2 SafeVote.Cbor

private structure CurveVector where
  name : String
  shape : ContestShape
  key : ByteArray
  ballot : Digest
  expected : Digest
  raw : ByteArray

private def digest (b : ByteArray) : Digest := ⟨Profile.sha b, Log.sha_size b⟩

private def readHex (s : String) : IO ByteArray := do
  let some b := Hash.Sha256.Hex.decode? s | throw (IO.userError "invalid vector hex")
  return b

private def readDigest (s : String) : IO Digest := do
  let b ← readHex s
  if h : b.size = 32 then return ⟨b,h⟩
  else throw (IO.userError "invalid vector digest width")

private def readVector (line : String) : IO CurveVector := do
  let [name, contest, c, b, l, ranked, key, ballot, expected, raw] := line.splitOn " "
    | throw (IO.userError "wrong vector field count")
  let some c := c.toNat? | throw (IO.userError "invalid columns")
  let some b := b.toNat? | throw (IO.userError "invalid bound")
  let some l := l.toNat? | throw (IO.userError "invalid limit")
  unless ranked == "0" || ranked == "1" do throw (IO.userError "invalid rank flag")
  let id : Token ← if h : isToken contest then pure ⟨contest,h⟩ else throw (IO.userError "invalid contest")
  return ⟨name, ⟨id, c, b, l, ranked == "1", 0⟩, ← readHex key,
    ← readDigest ballot, ← readDigest expected, ← readHex raw⟩

private def expect (v : CurveVector) (caseName wanted : String)
    (budget := ContestRandomness.profileBudget) : IO Unit := do
  let actual := match CurveParts.verify v.shape budget v.ballot v.key v.expected v.raw with
    | .ok () => "ok"
    | .error reason => reason
  unless actual == wanted do
    throw (IO.userError s!"{v.name}/{caseName}: expected {wanted}, got {actual}")

private def rebound (v : CurveVector) (raw : ByteArray) : CurveVector :=
  { v with raw, expected := digest raw }

private def announced (v : CurveVector) (caseName wanted : String) (body : Value) : IO Unit :=
  expect (rebound v (Cbor.encode body)) caseName wanted

private def changedProof (proof : Value) (f : ByteArray → ByteArray) : IO Value := do
  let .array (.array [challenge, .bytes response] :: rest) := proof
    | throw (IO.userError "expected proof with scalar pair")
  return .array (.array [challenge, .bytes (f response)] :: rest)

private def increment (b : ByteArray) : ByteArray :=
  Profile.fixed 48 ((Profile.num b + 1) % Sig.Ecdsa.P384.n)

private def exercise (v : CurveVector) : IO Unit := do
  expect v "honest" "ok"
  let .ok (.array [contest, .array columns, .array proofs, .array limit, text]) :=
    Cbor.decode ⟨16, BallotPart.maxBytes⟩ v.raw | throw (IO.userError "invalid reference body")
  let p :: tail := proofs | throw (IO.userError "missing selection")
  let body (cs ps lim : List Value) := Value.array [contest, .array cs, .array ps, .array lim, text]
  for (proof, index) in proofs.zipIdx do
    announced v s!"selection-response-{index}" "proof.selection"
      (body columns (proofs.set index (← changedProof proof increment)) limit)
  if ContestRandomness.needsLimit v.shape then
    let [aggregate] := limit | throw (IO.userError "missing required aggregate")
    announced v "limit-response" "proof.limit" (body columns proofs [← changedProof aggregate increment])
    announced v "omit-limit" "ballot.shape" (body columns proofs [])
  else
    unless limit.isEmpty do throw (IO.userError "unexpected reference aggregate")
    announced v "extra-limit" "ballot.shape" (body columns proofs [p])
  if v.name != "binary-limited" then return

  -- Keep both proofs and ciphertexts paired, but move them to another index.
  let a :: b :: cs := columns | throw (IO.userError "need two ciphertexts")
  let q :: ps := tail | throw (IO.userError "need two proofs")
  announced v "column-index" "proof.selection" (body (b :: a :: cs) (q :: p :: ps) limit)
  announced v "displaced-proof" "proof.selection" (body columns (q :: p :: ps) limit)
  let newId := Token.of "other"
  announced { v with shape := {v.shape with id := newId} } "contest-scope" "proof.selection"
    (.array [.text newId.val, .array columns, .array proofs, .array limit, text])
  expect { v with ballot := digest v.ballot.val } "ballot-scope" "proof.selection"
  expect { v with expected := digest v.expected.val } "signed-digest" "ballot.part"
  for key in [v.key.extract 1 v.key.size, Profile.zeros 49, v.key.set! 0 4] do
    expect {v with key} "invalid-key" "suite.element"
  expect {v with key := v.key.set! 0 (v.key[0]! ^^^ 1)} "other-valid-key" "proof.selection"
  let .array [.bytes alpha, .bytes beta] := a | throw (IO.userError "invalid ciphertext")
  let alterFirst (x y : ByteArray) := body (.array [.bytes x, .bytes y] :: b :: cs) proofs limit
  announced v "identity-alpha" "ballot.shape" (alterFirst (Profile.zeros 49) beta)
  announced v "short-alpha" "suite.element" (alterFirst (alpha.extract 1 49) beta)
  announced v "identity-beta-with-stale-proof" "proof.selection" (alterFirst alpha (Profile.zeros 49))
  announced v "noncanonical-x" "suite.element"
    (alterFirst alpha ((ByteArray.empty.push 2) ++ Profile.fixed 48 Sig.Ecdsa.P384.p))
  -- x = 1 is in the field, but x³ + ax + b is a nonsquare.
  announced v "off-curve-beta" "suite.element"
    (alterFirst alpha ((ByteArray.empty.push 2) ++ Profile.fixed 48 1))
  announced v "short-response" "suite.element"
    (body columns ((← changedProof p (·.extract 1 48)) :: tail) limit)
  announced v "out-of-range-response" "suite.element"
    (body columns ((← changedProof p (fun _ => Profile.fixed 48 Sig.Ecdsa.P384.n)) :: tail) limit)
  let .array branches := p | throw (IO.userError "invalid proof")
  announced v "branch-count" "ballot.shape" (body columns (.array branches.tail :: tail) limit)
  announced v "missing-proof" "ballot.shape" (body columns tail limit)
  announced v "column-count" "ballot.column-count" (body (b :: cs) proofs limit)
  announced v "unannounced-text" "ballot.shape"
    (.array [contest, .array columns, .array proofs, .array limit, .array [.array [a]]])
  expect {v with shape := {v.shape with textCiphertexts := 1}} "unsupported-text" "class.unsupported"
  expect {v with shape := {v.shape with bound := 0}} "zero-bound" "definition.invalid"
  expect {v with shape := {v.shape with ranked := true, votesAllowed := 2}} "rank-limit" "definition.invalid"
  expect v "columns-cap" "limits.exceeded" ⟨(v.shape.columns - 1).toUInt64, 100⟩
  expect v "derivation-cap" "limits.exceeded" ⟨100, (ContestRandomness.cost v.shape - 1).toUInt64⟩
  expect (rebound v (v.raw.push 0)) "trailing-byte" "encoding.trailing"
  expect (rebound v (⟨#[0x98,5]⟩ ++ v.raw.extract 1 v.raw.size)) "wide-array" "encoding.not-shortest"

private def matrix : List (String × String × Nat × Nat × Nat × Bool) := [
  ("binary-limited", "city", 3, 1, 1, false), ("binary-threshold", "ward", 2, 1, 2, false),
  ("binary-above", "council", 2, 1, 3, false), ("weighted-limited", "scores", 3, 2, 3, false),
  ("weighted-threshold", "points", 2, 3, 6, false), ("ranked", "ranks", 3, 2, 1, true)]

def main : IO Unit := do
  let file ← IO.FS.readFile "tests/fixtures/curve-parts.txt"
  let vectors ← file.trimAscii.toString.splitOn "\n" |>.mapM readVector
  let shapes := vectors.map fun v =>
    (v.name, v.shape.id.val, v.shape.columns, v.shape.bound, v.shape.votesAllowed, v.shape.ranked)
  unless shapes.length == matrix.length && matrix.all shapes.contains do
    throw (IO.userError "P-384 proof matrix missing, duplicated or changed")
  for v in vectors do exercise v
  IO.println "P-384 ballot-part vectors passed all six shape cases and their altered proofs."
