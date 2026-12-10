import Hash.Sha256.Api
import SafeVote.ElectionGuard.Parameters
import Std

namespace SafeVote.Profile

abbrev Bytes := ByteArray
abbrev Check := Except String

def require (ok : Bool) (reason : String) : Check Unit := if ok then .ok () else .error reason
def sha (b : Bytes) : Bytes := (Hash.Sha256.sha256 b).bytes
def domain (label : String) (payload : Bytes) : Bytes :=
  sha (("SafeVote/remote-1/" ++ label).toUTF8.push 0 ++ payload)
def num (b : Bytes) : Nat := b.data.foldl (fun n x => n * 256 + x.toNat) 0
def fixed (width n : Nat) : Bytes :=
  ⟨(Array.range width).map (fun i => (n >>> (8 * (width - 1 - i))).toUInt8)⟩
def word (n : Nat) : Bytes := ElectionGuard.be32 n.toUInt32
def join (xs : List Bytes) : Bytes := xs.foldl (· ++ ·) ByteArray.empty
def zeros (n : Nat) : Bytes := ⟨Array.replicate n 0⟩

def p := num ElectionGuard.standardGroup.p
def q := num ElectionGuard.standardGroup.q
def g := num ElectionGuard.standardGroup.g
/- A proof never needs the digits of these three numbers. Unfolding one of them
   makes Lean evaluate it from its bytes, which takes seconds or runs out of
   stack. The attribute stops the elaborator from doing that while it compares
   terms. `Profile/Parameters.lean` proves the facts about the three numbers. -/
attribute [irreducible] p q g

/-- The value of `q`, computed by the kernel from its bytes. -/
theorem q_value : q = 2 ^ 256 - 189 := by decide +kernel

def power (a x : Nat) := Nat.powMod a x p
def mul (a b : Nat) := a * b % p
def member (a : Nat) := 0 < a && a < p && power a q == 1
def point := fixed 512
def scalar := fixed 32

/-- RFC 8017 §§8.1, 9.1.2. Input is the role-separated message, signed with
    SHA-256, 32 bytes of salt, MGF1-SHA256 and a 2048-bit public modulus. -/
def rsaKey (key : Bytes) : Bool :=
  key.size == 256 && key[0]! >= 128 && key[255]! % 2 == 1

def signatureOK (key message signature : Bytes) : Bool := Id.run do
  unless rsaKey key && signature.size == 256 do return false
  let n := num key
  let s := num signature
  if s >= n then return false
  let em := fixed 256 (Nat.powMod s 65537 n)
  unless em[255]! == 0xbc && em[0]! < 128 do return false
  let h := em.extract 223 255
  let mask := join ((List.range 7).map fun i => sha (h ++ word i))
  let mut db := ByteArray.empty
  for i in [:223] do
    let b := em[i]! ^^^ mask[i]!
    db := db.push (if i == 0 then b &&& 127 else b)
  return db.extract 0 190 == zeros 190 && db[190]! == 1 &&
    h == sha (zeros 8 ++ sha message ++ db.extract 191 223)

/-- A pair of group elements. `G` is the type the elements are written in. The
    fixed 4096-bit group writes them as numbers, and that is the default, so
    `Cipher` alone is the ciphertext of this profile. -/
structure Cipher (G : Type := Nat) where
  a : G
  b : G
  deriving DecidableEq, BEq

def Cipher.bytes (ct : Cipher) := point ct.a ++ point ct.b
def Cipher.valid (ct : Cipher) := ct.a != 1 && member ct.a && member ct.b
def Cipher.times (x y : Cipher) : Cipher := ⟨mul x.a y.a, mul x.b y.b⟩

structure Response where
  c : Nat
  v : Nat
  deriving DecidableEq

def Response.bytes (s : Response) := scalar s.c ++ scalar s.v
def Response.valid (s : Response) := s.c < q && s.v < q

structure Ballot where
  ct : Cipher
  zero : Response
  one : Response
  deriving DecidableEq

def Ballot.bytes (b : Ballot) := b.ct.bytes ++ b.zero.bytes ++ b.one.bytes

def commitments (left right publicLeft publicRight : Nat) (s : Response) : Bytes :=
  point (mul (power left s.v) (power publicLeft s.c)) ++
  point (mul (power right s.v) (power publicRight s.c))

/-- The verifier can use an equivalent reconstruction for public responses.
    Keep the challenge, validity checks and their order in one definition. -/
@[inline] def bitOKUsing (valid : Cipher → Bool) (_ : valid = Cipher.valid)
    (reconstruct : Nat → Nat → Nat → Nat → Response → Bytes)
    (_ : reconstruct = commitments)
    (pin : Bytes) (key : Nat) (b : Ballot) : Bool := Id.run do
  unless valid b.ct && b.zero.valid && b.one.valid do return false
  let zero := reconstruct g key b.ct.a b.ct.b b.zero
  let one := reconstruct g key b.ct.a (mul b.ct.b (power g (q - 1))) b.one
  let e := num (domain "bit" (pin ++ point key ++ b.ct.bytes ++ zero ++ one)) % q
  return (b.zero.c + b.one.c) % q == e

@[inline] def bitOKWith := bitOKUsing Cipher.valid rfl

def bitOK := bitOKWith commitments rfl

private def encryptUsing (left right : Nat → Nat) (nonce : Nat) (yes : Bool) : Cipher :=
  ⟨left nonce, mul (right nonce) (if yes then g else 1)⟩

/-- For an audit-only ballot opening or synthetic practice. Never publish a cast nonce. -/
def encryption (key nonce : Nat) (yes : Bool) : Cipher :=
  encryptUsing (power g) (power key) nonce yes

theorem encryption_eq (key nonce : Nat) (yes : Bool) :
    encryption key nonce yes = ⟨power g nonce, mul (power key nonce) (if yes then g else 1)⟩ := rfl

/-- The prover may use the known opening of its own freshly prepared ciphertext.
    This function is never used to check a response supplied by another party. -/
def simulated (key nonce : Nat) (yes : Bool) (sim : Response)
    (ct : { x // x = encryption key nonce yes }) : Bytes :=
  commitments g key ct.val.a (if yes then ct.val.b else mul ct.val.b (power g (q - 1))) sim

/-- The election supplies the two fixed public bases. Any alternative must
    prove equality for both powers and the simulated branch. -/
structure Bases (key : Nat) where
  generator : Nat → Nat
  election : Nat → Nat
  other : (nonce : Nat) → (yes : Bool) → Response →
    { x // x = encryption key nonce yes } → Bytes
  generator_eq : generator = power g
  election_eq : election = power key
  other_eq : other = simulated key

def Bases.standard (key : Nat) : Bases key :=
  ⟨power g, power key, simulated key, rfl, rfl, rfl⟩

theorem Bases.eq_standard {key : Nat} (ops : Bases key) : ops = standard key := by
  obtain ⟨_, _, _, rfl, rfl, rfl⟩ := ops
  rfl

/-- Offline research ballot preparation. All four scalars come from the host.
    This Nat-based implementation offers no constant-time execution guarantee. -/
def prepareUsing (pin : Bytes) (key : Nat) (ops : Bases key) (yes : Bool)
    (nonce witness : Nat) (sim : Response) :
    Check Ballot := do
  require (0 < nonce && nonce < q && 0 < witness && witness < q && sim.valid) "invalid-randomness"
  let ct := encryptUsing ops.generator ops.election nonce yes
  have opened : ct = encryption key nonce yes := by
    unfold ct
    rw [ops.generator_eq, ops.election_eq]
    rfl
  let honest := point (ops.generator witness) ++ point (ops.election witness)
  let other := ops.other nonce yes sim ⟨ct, opened⟩
  let transcripts := if yes then other ++ honest else honest ++ other
  let total := num (domain "bit" (pin ++ point key ++ ct.bytes ++ transcripts)) % q
  let c := (total + q - sim.c) % q
  let real : Response := ⟨c, (witness + q - c * nonce % q) % q⟩
  return if yes then ⟨ct, sim, real⟩ else ⟨ct, real, sim⟩

def prepare (pin : Bytes) (key : Nat) := prepareUsing pin key (.standard key)

def decryptOK (statement : Bytes) (key : Nat) (ct : Cipher) (yes : Nat) (s : Response) : Bool := Id.run do
  unless ct.valid && s.valid && yes < q do return false
  let factor := mul ct.b (power g ((q - yes) % q))
  let proof := commitments g ct.a key factor s
  return s.c == num (domain "decrypt" (statement ++ word yes ++ proof)) % q

end SafeVote.Profile
