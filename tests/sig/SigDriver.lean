import SafeVote.Sig

/-! The test driver for `SafeVote.Sig`. It reads one request per line on standard input and
answers each with one line on standard output. Byte strings are hexadecimal; `-` is the empty
string. It exists for the tests in `tests/test_sig.ts` and is not part of the verifier.

    hash <name> <message> [<output bytes>[,<output bytes>]*]
    monte <sha2|sha3> <name> <seed>
    verify <type> <public key> <message> <signature> <context> [<second context>]
    verify internal:<parameter set> <public key> <message> <signature>
    time <count> <type> <the arguments of verify>
-/

open SafeVote.Sig

def hexDigit (c : UInt8) : Option UInt8 :=
  if 48 ≤ c && c ≤ 57 then some (c - 48)
  else if 97 ≤ c && c ≤ 102 then some (c - 87)
  else if 65 ≤ c && c ≤ 70 then some (c - 55)
  else none

def unhex (text : String) : Option ByteArray := Id.run do
  if text == "-" then return some ByteArray.empty
  let digits := text.toUTF8
  if digits.size % 2 != 0 then return none
  let mut out := ByteArray.emptyWithCapacity (digits.size / 2)
  for i in [0:digits.size / 2] do
    match hexDigit digits[2 * i]!, hexDigit digits[2 * i + 1]! with
    | some hi, some lo => out := out.push (hi * 16 + lo)
    | _, _ => return none
  return some out

def hex (bytes : ByteArray) : String := Id.run do
  if bytes.isEmpty then return "-"
  let digits := "0123456789abcdef".toUTF8
  let mut out := ByteArray.emptyWithCapacity (2 * bytes.size)
  for b in bytes do
    out := (out.push digits[(b >>> 4).toNat]!).push digits[(b &&& 15).toNat]!
  return String.fromUTF8! out

/-- The output of a sponge that is squeezed in pieces of the given lengths, one after another. -/
def squeezed (sponge : Keccak.Sponge) (pieces : List Nat) : ByteArray :=
  (pieces.foldl (init := (ByteArray.empty, sponge)) fun (Z, sponge) d =>
    let (piece, sponge) := sponge.squeeze d
    (Z ++ piece, sponge)).1

/-- A hash function by name. An extendable-output function takes its output length; given
    several lengths, it is squeezed piece by piece and the pieces are printed as one string. -/
def hash (name : String) (M : ByteArray) (pieces : List Nat) : Option ByteArray :=
  match name, pieces with
  | "sha3-224", [] => some (Keccak.sha3_224 M)
  | "sha3-256", [] => some (Keccak.sha3_256 M)
  | "sha3-384", [] => some (Keccak.sha3_384 M)
  | "sha3-512", [] => some (Keccak.sha3_512 M)
  | "shake128", [d] => some (Keccak.shake128 M d)
  | "shake256", [d] => some (Keccak.shake256 M d)
  | "shake128", _ :: _ => some (squeezed (Keccak.absorb 256 0x1F M) pieces)
  | "shake256", _ :: _ => some (squeezed (Keccak.absorb 512 0x1F M) pieces)
  | "sha384", [] => some (Sha512.sha384 M)
  | "sha512", [] => some (Sha512.sha512 M)
  | _, _ => none

/-- The Monte Carlo test of the SHA-3 Validation System (SHA3VS, §6.2.3): 100 checkpoints, each
    after 1000 digests, where every message is the digest before it. -/
def monteSha3 (Hash : ByteArray → ByteArray) (seed : ByteArray) : Array ByteArray := Id.run do
  let mut MD := seed
  let mut checkpoints := #[]
  for _ in [0:100] do
    for _ in [0:1000] do
      MD := Hash MD
    checkpoints := checkpoints.push MD
  return checkpoints

/-- The Monte Carlo test of the Secure Hash Algorithm Validation System (SHAVS, §6.4): 100
    checkpoints, each after 1000 digests, where every message is the three digests before it. -/
def monteSha2 (Hash : ByteArray → ByteArray) (seed : ByteArray) : Array ByteArray := Id.run do
  let mut seed := seed
  let mut checkpoints := #[]
  for _ in [0:100] do
    let mut a := seed
    let mut b := seed
    let mut c := seed
    for _ in [0:1000] do
      let MD := Hash (a ++ b ++ c)
      a := b
      b := c
      c := MD
    seed := c
    checkpoints := checkpoints.push c
  return checkpoints

def mlDsa? (name : String) : Option MlDsa.Params :=
  [MlDsa.mlDsa44, MlDsa.mlDsa65, MlDsa.mlDsa87].find? (·.name == name)

def slhDsa? (name : String) : Option SlhDsa.Params :=
  [SlhDsa.sha2_128s, SlhDsa.sha2_192s, SlhDsa.sha2_256s].find? (·.name == name)

def curve? (name : String) : Option Ecdsa.Curve :=
  match name with
  | "p256" => some Ecdsa.P256
  | "p384" => some Ecdsa.P384
  | "p521" => some Ecdsa.P521
  | _ => none

/-- ECDSA over a curve with any of the hash functions, for the published vectors that pair a
    curve with a hash function of another size. -/
def ecdsa? (c h : String) : Option Ecdsa.Algorithm := do
  let Hash ← match h with
    | "sha256" => some Ecdsa.sha256
    | "sha384" => some Sha512.sha384
    | "sha512" => some Sha512.sha512
    | _ => none
  return ⟨s!"ecdsa-{c}-{h}", ← curve? c, Hash⟩

def composite? (name : String) : Option Composite.Algorithm :=
  match name with
  | "mldsa44-ecdsa-p256-sha256" => some Composite.MLDSA44_ECDSA_P256_SHA256
  | "mldsa65-ecdsa-p256-sha512" => some Composite.MLDSA65_ECDSA_P256_SHA512
  | "mldsa65-ecdsa-p384-sha512" => some Composite.MLDSA65_ECDSA_P384_SHA512
  | "mldsa87-ecdsa-p384-sha512" => some Composite.MLDSA87_ECDSA_P384_SHA512
  | "mldsa87-ecdsa-p521-sha512" => some Composite.MLDSA87_ECDSA_P521_SHA512
  | _ => none

/-- The signature type that a request names. Only the three-part type takes a second context,
    the one of its SLH-DSA part. -/
def sigType? (kind : List String) (second : List ByteArray) : Option SigType :=
  match kind, second with
  | ["ed25519"], [] => some .ed25519
  | [name], [] => (mlDsa? name).map .mlDsa <|> (slhDsa? name).map .slhDsa
  | ["ecdsa", c, h], [] => (ecdsa? c h).map .ecdsa
  | ["ecdsa-der", c, h], [] => (ecdsa? c h).map .ecdsaDer
  | ["composite", name], [] => (composite? name).map .composite
  | ["composite-der", name], [] => (composite? name).map .compositeDer
  | ["composite-slh", name, slh], [slhCtx] =>
    do return .compositeSlhDsa (← composite? name) (← slhDsa? slh) slhCtx
  | _, _ => none

/-- The verdict of one verification request, or `none` for a request that is not understood.
    Every type goes through `SafeVote.Sig.verify`; `internal:` reaches `ML-DSA.Verify_internal`
    and `slh_verify_internal` for the published vectors that are stated on them. -/
def verdict (kind : String) (arguments : List ByteArray) : Option Bool :=
  match kind.splitOn ":", arguments with
  | ["internal", name], [pk, M', signature] =>
    (mlDsa? name).map (MlDsa.Verify_internal · pk M' signature) <|>
      (slhDsa? name).map (SlhDsa.slh_verify_internal · M' signature pk)
  | kind, pk :: M :: signature :: ctx :: second =>
    (sigType? kind second).map (verify · pk M signature ctx)
  | _, _ => none

def answer (words : List String) : IO String := do
  match words with
  | ["hash", name, message] =>
    match unhex message with
    | some M => return (hash name M []).elim "error unknown-hash" hex
    | none => return "error bad-hex"
  | ["hash", name, message, lengths] =>
    match unhex message, (lengths.splitOn ",").mapM String.toNat? with
    | some M, some pieces => return (hash name M pieces).elim "error unknown-hash" hex
    | _, _ => return "error bad-argument"
  | ["monte", family, name, seed] =>
    match unhex seed, hash name ByteArray.empty [], family with
    | some seed, some _, "sha3" =>
      return ",".intercalate ((monteSha3 (fun M => (hash name M []).getD M) seed).map hex).toList
    | some seed, some _, "sha2" =>
      return ",".intercalate ((monteSha2 (fun M => (hash name M []).getD M) seed).map hex).toList
    | _, _, _ => return "error bad-argument"
  | "verify" :: kind :: arguments =>
    match arguments.mapM unhex with
    | some arguments =>
      match verdict kind arguments with
      | some ok => return if ok then "1" else "0"
      | none => return "error unknown-request"
    | none => return "error bad-hex"
  | "time" :: count :: kind :: arguments =>
    match arguments.mapM unhex, count.toNat? with
    | some arguments, some count =>
      let start ← IO.monoNanosNow
      let mut accepted := 0
      for _ in [0:count] do
        if verdict kind arguments == some true then accepted := accepted + 1
      let stop ← IO.monoNanosNow
      return s!"{(stop - start) / count} {accepted}"
    | _, _ => return "error bad-argument"
  | _ => return "error unknown-request"

partial def serve (input output : IO.FS.Stream) : IO Unit := do
  let line ← input.getLine
  if line.isEmpty then return
  output.putStrLn (← answer (line.trimAscii.toString.splitOn " "))
  output.flush
  serve input output

def main : IO Unit := do
  serve (← IO.getStdin) (← IO.getStdout)
