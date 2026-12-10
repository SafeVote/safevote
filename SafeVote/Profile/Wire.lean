import SafeVote.Profile.Board
import SafeVote.Wire.Decode

namespace SafeVote.Wire.ProfileWire
open Lean SafeVote.Profile

def rsa (j : Json) : Decode Bytes := do
  let b ← hexBytes j
  if b.size != 256 then throw "invalid-rsa-width"
  return b

def groupPoint (j : Json) : Decode Nat := do
  let b ← hexChunks j 512
  if b.size != 512 then throw "invalid-group-width"
  return num b

def groupJson (n : Nat) : Json :=
  let b := point n
  toJson [Hash.Sha256.Hex.encode (b.extract 0 256), Hash.Sha256.Hex.encode (b.extract 256 512)]
def hex (b : Bytes) := toJson (Hash.Sha256.Hex.encode b)
private def small (j : Json) : Decode Nat := return num (← hex32 j)
def response : Json → Decode Response
  | .arr #[c,v] => return ⟨← small c, ← small v⟩ | _ => .error "invalid-wire"
def responseJson (s : Response) := Json.arr #[hex (scalar s.c), hex (scalar s.v)]
private def cipher : Json → Decode Cipher
  | .arr #[a,b] => return ⟨← groupPoint a, ← groupPoint b⟩ | _ => .error "invalid-wire"
def ballot : Json → Decode Ballot
  | .arr #[ct,z,o] => return ⟨← cipher ct, ← response z, ← response o⟩ | _ => .error "invalid-wire"
def ballotJson (b : Ballot) :=
  Json.arr #[.arr #[groupJson b.ct.a, groupJson b.ct.b], responseJson b.zero, responseJson b.one]
def signer : Json → Decode Signature
  | .arr #[i,s] => return ⟨← decimal i, ← rsa s⟩ | _ => .error "invalid-wire"

end SafeVote.Wire.ProfileWire
