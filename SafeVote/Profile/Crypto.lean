import Hash.Sha256.Api
import SafeVote.ElectionGuard.Parameters
import Std

namespace SafeVote.Profile

abbrev Bytes := ByteArray
abbrev Check := Except String

def require (ok : Bool) (reason : String) : Check Unit := if ok then .ok () else .error reason
def sha (b : Bytes) : Bytes := (Hash.Sha256.sha256 b).bytes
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

def Response.valid (s : Response) := s.c < q && s.v < q

def commitments (left right publicLeft publicRight : Nat) (s : Response) : Bytes :=
  point (mul (power left s.v) (power publicLeft s.c)) ++
  point (mul (power right s.v) (power publicRight s.c))

end SafeVote.Profile
