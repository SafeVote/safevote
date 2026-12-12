import SafeVote.Shared.Complaint

/-! Public, deterministic test doubles for the complaint adjudicator. The envelope
stores one plaintext octet alongside its tag, and anyone can compute the signatures.
These fixtures exercise the evidence bindings and verdicts. -/

open SafeVote.Shared.Complaint

private def repeated (n : Nat) (b : UInt8) : ByteArray := ⟨Array.replicate n b⟩

private def octet (b : UInt8) : ByteArray := ⟨#[b]⟩

private def sign (key message : ByteArray) := digest (key ++ message)

private def scopeBytes (s : Context) : ByteArray :=
  s.election ++ s.roll ++ s!"{s.attempt}:{s.guardian}".toUTF8

private def keys (family : UInt8) (seed : ByteArray) : ByteArray × ByteArray :=
  let pad := if family == 1 then 1568 - 32 else 49 - 32
  -- The KEM public key depends on d alone. The rejection secret z, the
  -- second half of the seed, still contributes to the decapsulation key.
  let publicSeed := if family == 1 then seed.extract 0 32 else seed
  (repeated pad family ++ digest (octet family ++ octet 0 ++ publicSeed),
    digest (octet family ++ octet 1 ++ seed))

private def privateKeys (seeds : Pair) : Pair :=
  ⟨(keys 1 seeds.kem).2, (keys 2 seeds.ecdh).2⟩

private def sharedSecret (sk encapsulation : ByteArray) := digest (sk ++ encapsulation)

private def tag (ctx : Context) (kem ecdh share : ByteArray) :=
  digest (scopeBytes ctx ++ kem ++ ecdh ++ share)

private def kemCt := repeated 1568 11
private def peer := repeated 49 12

private def envelopeFor (ctx : Context) (seeds : Pair) (share : ByteArray) : ByteArray :=
  let sk := privateKeys seeds
  kemCt ++ peer ++ share ++ tag ctx (sharedSecret sk.kem kemCt) (sharedSecret sk.ecdh peer) share

private def ops : Ops where
  verify key message signature := signature == sign key message
  kemKeygen := keys 1
  ecdhKeygen := keys 2
  splitEnvelope bytes := do
    guard (bytes.size == 1568 + 49 + 33)
    return (bytes.extract 0 1568, bytes.extract 1568 (1568+49),
      bytes.extract (1568+49) bytes.size)
  decapsulate := sharedSecret
  ecdh sk pk := if pk == peer then some (sharedSecret sk pk) else none
  authenticate ctx kem ecdh body := do
    let share := body.extract 0 1
    guard (body == share ++ tag ctx kem ecdh share)
    return share
  validShare _ statement share := share.size == 1 && statement == digest share

private def scope : Context := ⟨repeated 32 1, repeated 32 2, 1, 1⟩
private def seeds : Pair := ⟨repeated 64 3, repeated 48 4⟩
private def otherSeeds : Pair := ⟨repeated 64 5, repeated 48 6⟩
private def registrar := "fixture registrar".toUTF8
private def voter := "fixture voter".toUTF8
private def expected := octet 7
private def guardianKey := "fixture guardian".toUTF8

/-- Vary only the archived delivery. Recompute every affected digest and signature so
    malformed or misaddressed envelopes reach the opener under legitimate evidence. -/
private def fixture (envelope : ByteArray) : Pins × Evidence := Id.run do
  let slot := slotFor ops scope seeds
  let roster := [slot, slotFor ops {scope with guardian := 2} otherSeeds]
  let stmt : Statement := ⟨scope, slotDigest slot, envelopeDigest envelope, digest expected⟩
  let registry := registryMessage roster
  let vote := statementMessage stmt
  let pins : Pins := ⟨scope, registrar, voter, digest registry, digest vote, guardianKey⟩
  let e : Evidence := ⟨roster, sign registrar registry, stmt, sign voter vote, seeds, envelope,
    sign guardianKey (complaintMessage stmt)⟩
  return (pins, e)

private def expect (caseName : String) (expected actual : Verdict) : IO Unit := do
  unless actual == expected do throw (IO.userError s!"{caseName}: expected {repr expected}, got {repr actual}")

def main : IO Unit := do
  let good := envelopeFor scope seeds expected
  let bad := envelopeFor scope seeds (octet 9)
  let (p, e) := fixture bad
  expect "signed complaint proves a bad share" .badShare (check ops p e)
  let run (packet : ByteArray) := let (pin, evidence) := fixture packet; check ops pin evidence
  expect "signed complaint against a valid share" .falseComplaint (run good)
  expect "signed truncated encapsulation" .openingFailed (run (octet 1))
  expect "signed invalid ECDH peer" .openingFailed
    (run (kemCt ++ repeated 49 0 ++ good.extract (1568+49) good.size))
  expect "signed incorrect authenticator" .openingFailed (run (good.set! (good.size - 1) (good[good.size - 1]! ^^^ 1)))
  expect "signed ciphertext for another attempt" .openingFailed
    (run (envelopeFor {scope with attempt := 2} seeds expected))
  expect "signed ciphertext for another seed" .openingFailed (run (envelopeFor scope otherSeeds expected))
  let refuse (name : String) (pins : Pins) (evidence : Evidence) :=
    expect name .unauthenticated (check ops pins evidence)
  refuse "wrong election" {p with scope := {scope with election := repeated 32 15}} e
  refuse "wrong voter roll" {p with scope := {scope with roll := repeated 32 15}} e
  refuse "wrong attempt" {p with scope := {scope with attempt := 2}} e
  refuse "wrong guardian index" {p with scope := {scope with guardian := 2}} e
  refuse "wrong registry pin" {p with registryDigest := digest good} e
  refuse "wrong statement pin" {p with statementDigest := digest good} e
  refuse "wrong registrar" {p with registrar := voter} e
  refuse "wrong voter" {p with voter := registrar} e
  refuse "wrong guardian signer" {p with guardianKey := voter} e
  refuse "substituted envelope" p {e with envelope := good}
  refuse "substituted share statement" p {e with statement := {e.statement with shareStatement := digest bad}}
  refuse "substituted registry order" p {e with roster := e.roster.reverse}
  refuse "substituted KEM seed" p {e with seeds := {seeds with kem := otherSeeds.kem}}
  let changedZ := seeds.kem.extract 0 32 ++ repeated 32 17
  unless (keys 1 changedZ).1 == (keys 1 seeds.kem).1 &&
      (keys 1 changedZ).2 != (keys 1 seeds.kem).2 do
    throw (IO.userError "control for KEM rejection seed")
  refuse "substituted KEM rejection seed has same public key" p
    {e with seeds := {seeds with kem := changedZ}}
  refuse "substituted ECDH seed" p {e with seeds := {seeds with ecdh := otherSeeds.ecdh}}
  refuse "truncated KEM seed" p {e with seeds := {seeds with kem := seeds.kem.extract 0 63}}
  refuse "truncated ECDH seed" p {e with seeds := {seeds with ecdh := seeds.ecdh.extract 0 47}}
  refuse "substituted registry signature" p {e with registrySignature := e.statementSignature}
  refuse "substituted voter signature" p {e with statementSignature := e.registrySignature}
  refuse "substituted complaint signature" p {e with complaintSignature := e.statementSignature}
  let reRegister (name : String) (roster : List Slot) := do
    let msg := registryMessage roster
    refuse name {p with registryDigest := digest msg}
      {e with roster := roster, registrySignature := sign registrar msg}
  let first := slotFor ops scope seeds
  let other := {scope with guardian := 2}
  reRegister "authentic registry omitted target slot" [slotFor ops other otherSeeds]
  reRegister "authentic registry reused KEM key" [first, slotFor ops other {otherSeeds with kem := seeds.kem}]
  reRegister "authentic registry reused ECDH key" [first, slotFor ops other {otherSeeds with ecdh := seeds.ecdh}]
  let attempts := List.replicate 50000 1
  unless keyPairsPerGuardian attempts == 50000 && keyPairsOverall attempts 5 == 250000 do
    throw (IO.userError "50,000 voters with one authorized attempt and five guardians")
  unless keyPairsPerGuardian [0,1,3] == 4 && keyPairsOverall [0,1,3] 5 == 20 do
    throw (IO.userError "counts follow authorized attempts for each voter")
