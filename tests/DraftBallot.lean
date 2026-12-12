import SafeVote.Format2.DraftBallot

/-! Public, synthetic vectors. The expected bytes were computed separately
    with Python modular arithmetic, hashlib and a literal CBOR layout. -/
open SafeVote SafeVote.Format2 SafeVote.Format2.DraftBallot SafeVote.Profile

private def repeated (n : UInt8) : Digest :=
  ⟨⟨Array.replicate 32 n⟩, by change (Array.replicate 32 n).size = 32; simp⟩

private def city : ContestShape := ⟨.of "city", 3, 2, 3, false, 0⟩
private def park : ContestShape := ⟨.of "park", 2, 1, 1, false, 0⟩
private def west : BallotStyle := ⟨.of "west", [city, park], by decide⟩
private def ballot : Snapshot :=
  ⟨SuiteSpec.int4096, 1, repeated 2, 0, power g 7, west,
    ⟨repeated 2, repeated 3, repeated 4, 42, west.id⟩⟩
private def seed : Nonce.Seed := ⟨zeros 32, by decide⟩
private def budget : ContestRandomness.Budget := ⟨5, 50⟩
private def marks := [[0,1,2], [0,1]]

private def signingInputHex : String := String.join [
  "7376322f69640084582002020202020202020202020202020202020202020202020202020202020202026d62616c6c6f",
  "742d686561646572018682667075626c6963582003030303030303030303030303030303030303030303030303030303",
  "030303035820040404040404040404040404040404040404040404040404040404040404040400182a64776573748282",
  "64636974795820185ca170b28b846302b8278d0ef559882ea35471e42febb579149f7ab2eac1a482647061726b582045",
  "be46ab3deeb48696abfacba312d651da624f7d9b2f6ace7dcff5b7cded2bc6"]

private def unwrap {α} : Check α → IO α
  | .ok a => pure a
  | .error e => throw (IO.userError e)

private def refused {α} (result : Check α) (reason : String) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError ("accepted instead of " ++ reason))
  | .error e => unless e == reason do throw (IO.userError ("expected " ++ reason ++ ", got " ++ e))

def main : IO Unit := do
  let checked ← unwrap (prepare ballot budget seed marks)
  let h := checked.val.header
  let parts := checked.val.parts
  unless parts.map ByteArray.size == [4004, 2489] &&
      Hash.Sha256.Hex.encode (signingInput checked) == signingInputHex &&
      Hash.Sha256.Hex.encode (tracker checked).val ==
        "9eb5bc032aa0bb769a8b95a9360568e17e6e8b129fc22c59b494d1dc917197d7" do
    throw (IO.userError "independent public header vector")
  -- The synthetic signature tests only the signed statement boundary.
  let signed ← unwrap (withSignature checked ⟨#[1,2]⟩)
  -- Attachment checks framing only. Signature validity belongs to SignedBallot.
  for width in [3405, 65536] do
    let attached ← unwrap (withSignature checked (zeros width))
    unwrap (checkParts ballot budget attached parts)
    unless BallotHeader.signingInput ballot.version ballot.election attached == signingInput checked do
      throw (IO.userError "attachment changed signing input")
  refused (withSignature checked .empty) "ballot.signature"
  refused (withSignature checked (zeros headerLimit)) "row.oversize"
  refused (withSignature checked (zeros (headerLimit + 1))) "row.oversize"
  let oversized := {h with signature := ⟨zeros headerLimit, by
    change (Array.replicate headerLimit (0 : UInt8)).size ≤ headerLimit
    simp⟩}
  refused (checkParts ballot budget oversized parts) "row.oversize"
  let raw := BallotHeader.codec.encode signed
  let entry : LogEntry := ⟨.of "ballot-header", 1, true, tracker checked,
    ContestProof.digest raw, signed.publicFields⟩
  let parsed ← unwrap (BallotHeader.bind ballot.version ballot.election entry raw)
  unwrap (checkParts ballot budget parsed parts)
  refused (checkParts ballot budget h parts.reverse) "ballot.part"
  refused (checkParts ballot budget h (parts.take 1)) "row.missing"
  refused (checkParts ballot budget h (parts ++ parts)) "ballot.part"
  refused (checkParts ballot budget {h with revision := 41} parts) "ballot.revision"
  refused (checkParts ballot budget {h with state := 1} parts) "ballot.state"
  refused (checkParts ballot budget {h with styleId := .of "east"} parts) "ballot.style"
  refused (checkParts ballot budget {h with credentialId := repeated 0} parts) "ballot.credential"
  refused (checkParts ballot budget {h with handle := repeated 0} parts) "ballot.handle"
  let amended := {ballot with state := 1, binding := {ballot.binding with amendment := repeated 5}}
  refused (checkParts amended budget {h with state := 1} parts) "proof.selection"
  for cap in [ContestRandomness.Budget.mk 4 50, ⟨5, 49⟩] do
    refused (prepare ballot cap seed marks) "limits.exceeded"
    refused (checkParts ballot cap h parts) "limits.exceeded"
  -- Each contest fits by itself. The two extra text cells make the whole
  -- style cost 52 draws, checked before the first encrypted part is inspected.
  let textStyle : BallotStyle := ⟨west.id,
    [{city with textCiphertexts := 1}, {park with textCiphertexts := 1}], by decide⟩
  let withText := {ballot with style := textStyle}
  unwrap (allowed withText ⟨5, 52⟩)
  refused (checkParts withText ⟨5, 51⟩ h parts) "limits.exceeded"
  for bad in [marks.take 1, marks ++ marks] do
    refused (prepare ballot budget seed bad) "ballot.style"
  refused (prepare ballot budget seed [[0,1,2],[1,1]]) "invalid-preparation"
  refused (prepare {ballot with election := repeated 0} budget seed marks) "ballot.state"
  refused (prepare {ballot with suite := SuiteSpec.p384} budget seed marks) "class.unsupported"
  let altered := {SuiteSpec.int4096 with scalarBytes := 31}
  refused (prepare {ballot with suite := altered} budget seed marks) "suite.params"
  IO.println "Two draft contests matched the independent signing input and tracker."
