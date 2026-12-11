import SafeVote.Format2.ReadyBase
import SafeVote.Format2.Readiness

/-! Independent integer answers for §§1.6 and 9.5. Python hashlib.sha256 and
    pow used p, q and g from examples/eg-context.json. The reference hashed
    literal CBOR headers 81 58 20 for [code], 83 58 20 for [digest,0,i] and
    concatenated all 17 hashes (i = 0..16) before reducing modulo p. Both
    first candidates were nonidentity after raising to (p-1)/q.

    The proof reference used 86 58 20, the code, a one-byte guardian index,
    three 59 02 00 byte strings and an 82 pair of the same width. It computed
    U and V directly from the public test nonce, then v = nonce - c*s mod q. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error reason => throw (IO.userError reason)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def sample (offset : Nat) : Digest :=
  ⟨⟨(Array.range 32).map fun i => (offset + i).toUInt8⟩, by simp [ByteArray.size]⟩

private def checkBase (code : Digest) (expected : String) : IO Nat := do
  let base ← unwrap (ReadyBase.derive code)
  unless base != 1 && member base && Hash.Sha256.Hex.encode (sha (point base)) == expected do
    throw (IO.userError "wrong integer readiness base")
  return base

def main : IO Unit := do
  -- Same election as tests/ElectionContext.lean, with public polynomial 7 + 3x.
  let keys ← unwrap (ElectionContext.Keys.read 3 (point (power g 7))
    ([10,13,16].map fun x => point (power g x)))
  let code := ElectionContext.election (sample 0) (sample 32) (sample 64) keys
  unless Hash.Sha256.Hex.encode code.val ==
      "9f059d6a523ed1330fe1b35dec5c48a77948e41668a73bcfe0726a9ad971b2bc" do
    throw (IO.userError "wrong election code")
  let seed := ReadyBase.seed code
  unless Hash.Sha256.Hex.encode seed.val ==
      "ff5ca0f3b1bdcc804dd8b7ae91cd67b4c80e48d4324d840b3d67e59922251ac0" do
    throw (IO.userError "wrong ready-base domain")
  -- Exercise the last counter independently of the first-candidate success.
  unless Hash.Sha256.Hex.encode (sha (point (ReadyBase.candidate seed 15))) ==
      "51db16b7151764f208f96953e63b3816d8434661e3e9d60c3eff2c1308140191" do
    throw (IO.userError "wrong integer hash-to-group counter")
  let a ← checkBase code "77bab92db02ee1ff5ff77b7adfe46c52c733d66291f63d5b280d510fea0e3efd"
  let other := sample 0
  let alt ← checkBase other "85fcc495faed6e655308bbf6640e65a155f55b96b556a568bf8112b1ac9fe08e"
  let base := point a
  let factor := point (power a 13)
  let c := scalar 0xda73750787a80566055f9a8b50acc979795cc55eb749be76b853f0c0b8ba7e9c
  let v := scalar 0xe8230e9e1c77b9d1ba2526ece739c4d4d649fa30b14153f8a3bcc6369e87895d
  let commits := point (power g 37) ++ point (power a 37)
  let transcript := Readiness.input code 2 (point (power g 13)) base factor commits
  unless Hash.Sha256.Hex.encode (sha factor) ==
      "c6ba7399f2b034b2139e1b31725839b46d1b3f5b53e1904e4dd95d400b044653" &&
      transcript.size == 2622 && sha transcript == c do
    throw (IO.userError "wrong readiness factor or challenge input")
  let check := Readiness.verify code keys
  let _ ← unwrap (check 2 base factor c v)
  let _ ← unwrap (ReadyBase.verify code keys 2 factor c v)
  refused (ReadyBase.verify other keys 2 factor c v) "proof.ready"

  -- Change the code and base separately. The equation checker takes the
  -- base as an input, so its caller must derive it from the election code.
  refused (Readiness.verify other keys 2 base factor c v) "proof.ready"
  refused (check 2 (point alt) factor c v) "proof.ready"
  for index in [0,1,3,4,0xffffffffffffffff] do
    refused (check index base factor c v) "proof.ready"
  let swapped ← unwrap (ElectionContext.Keys.read 3 keys.jointBytes
    ([13,10,16].map fun x => point (power g x)))
  -- The same public key at a different index still changes the transcript.
  refused (Readiness.verify code swapped 1 base factor c v) "proof.ready"
  refused (Readiness.verify code swapped 2 base factor c v) "proof.ready"
  for wrong in [point 1, point (power a 10), point g] do
    refused (check 2 base wrong c v) "proof.ready"
  refused (check 2 base factor (scalar (num c + 1)) v) "proof.ready"
  refused (check 2 base factor c (scalar (num v + 1))) "proof.ready"
  refused (check 2 (point 1) factor c v) "suite.element"
  for bad in [point 0, point p, point (p-1), base.extract 1 512, zeros 1 ++ base] do
    refused (check 2 bad factor c v) "suite.element"
    refused (check 2 base bad c v) "suite.element"
  for bad in [scalar q, scalar (q+1), c.extract 1 32, zeros 1 ++ c] do
    refused (check 2 base factor bad v) "suite.element"
    refused (check 2 base factor c bad) "suite.element"

  -- A zero share has an identity public key and factor, with nonce 47.
  let zero ← unwrap (ElectionContext.Keys.read 2 (point g) [point 1, point (power g (q-1))])
  let z := scalar 0x61db1e35249a429b2d833f28ebafe65e083538450f89d7e79177f5dd5127586a
  let _ ← unwrap (Readiness.verify other zero 1 (point alt) (point 1) z (scalar 47))
  IO.println "Integer readiness bases, challenge transcript, guardian factors and refusals passed."
