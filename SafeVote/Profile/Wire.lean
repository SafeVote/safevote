import SafeVote.Profile.Audit
import SafeVote.Wire.Decode

namespace SafeVote.Wire.ProfileWire
open Lean SafeVote.Profile

private def rsa (j : Json) : Decode Bytes := do
  let b ← hexBytes j
  if b.size != 256 then throw "invalid-rsa-width"
  return b

private def groupPoint (j : Json) : Decode Nat := do
  let b ← hexChunks j 512
  if b.size != 512 then throw "invalid-group-width"
  return num b

private def groupJson (n : Nat) : Json :=
  let b := point n
  toJson [Hash.Sha256.Hex.encode (b.extract 0 256), Hash.Sha256.Hex.encode (b.extract 256 512)]
private def hex (b : Bytes) := toJson (Hash.Sha256.Hex.encode b)
private def small (j : Json) : Decode Nat := return num (← hex32 j)
private def choice : Json → Decode Bool
  | .str "yes" => .ok true | .str "no" => .ok false | _ => .error "invalid-choice"
private def response : Json → Decode Response
  | .arr #[c,v] => return ⟨← small c, ← small v⟩ | _ => .error "invalid-wire"
private def responseJson (s : Response) := Json.arr #[hex (scalar s.c), hex (scalar s.v)]
private def cipher : Json → Decode Cipher
  | .arr #[a,b] => return ⟨← groupPoint a, ← groupPoint b⟩ | _ => .error "invalid-wire"
private def ballot : Json → Decode Ballot
  | .arr #[ct,z,o] => return ⟨← cipher ct, ← response z, ← response o⟩ | _ => .error "invalid-wire"
private def ballotJson (b : Ballot) :=
  Json.arr #[.arr #[groupJson b.ct.a, groupJson b.ct.b], responseJson b.zero, responseJson b.one]
private def signer : Json → Decode Signature
  | .arr #[i,s] => return ⟨← decimal i, ← rsa s⟩ | _ => .error "invalid-wire"
private def checkpoint : Json → Decode Checkpoint
  | .arr #[ph,n,h,ss] => do
    let phase ← match ph with
      | .str "snapshot" => pure Phase.openLog | .str "close" => pure Phase.close
      | _ => throw "invalid-phase"
    return ⟨phase, ← decimal n, ← hex32 h, ← items ss 4 signer⟩
  | _ => .error "invalid-wire"
private def trusted : Json → Decode Config
  | .arr #[pin,.arr #[epoch,m,roll,key,issuer,intake,ws]] => do
    let c : Config := ⟨← hex32 epoch, ← hex32 m, ← hex32 roll, ← groupPoint key,
      ← rsa issuer, ← rsa intake, ← items ws 4 rsa⟩
    checkConfig (← hex32 pin) c
    return c
  | _ => .error "invalid-wire"
private def receipt : Json → Decode Receipt
  | .arr #[i,h,s] => return ⟨← decimal i, ← hex32 h, ← rsa s⟩ | _ => .error "invalid-wire"
private def inclusion : Json → Decode (Option Inclusion)
  | .arr #[] => return none
  | .arr #[h,path] => return some ⟨← hex32 h, ← items path 8 hex32⟩
  | _ => .error "invalid-wire"
private def opening : Json → Decode Opening
  | .arr #[h,n,s,b,auth,ack] => return ⟨← hex32 h, ← decimal n, ← hex32 s, ← ballot b,
      ← rsa auth, ← rsa ack⟩
  | _ => .error "invalid-wire"
private def resultData : Json → Decode ResultData
  | .arr #[n,ct,yes,proof] => return ⟨← decimal n, ← cipher ct, ← decimal yes, ← response proof⟩
  | _ => .error "invalid-wire"

private def label : Admission → String
  | .inSnapshot => "in-snapshot" | .inClose => "in-close" | .awaiting => "awaiting-publication"
  | .outsideClose => "outside-close" | .slotConflict => "slot-conflict"

def operations := ["remote-receipt", "remote-prefix", "remote-private-audit", "remote-result",
  "remote-prepare", "remote-challenge"]

def run (op : String) (trust body : Json) : Decode Json := do
  let c ← trusted trust
  let fields ← match op, body with
    | "remote-receipt", .arr #[rr,cp,proof] => do
      let r ← receipt rr
      let cp ← checkpoint cp
      let status ← checkReceipt c r cp (← inclusion proof)
      pure [("status", toJson (label status)), ("position", toJson r.index),
        ("checkpoint", hex (cp.digest c.pin))]
    | "remote-prefix", .arr #[old,newer,entries] => do
      let a ← checkpoint old
      let b ← checkpoint newer
      checkPrefix c a b (← items entries maxRecords hex32)
      pure [("from", hex (a.digest c.pin)), ("to", hex (b.digest c.pin))]
    | "remote-private-audit", .arr #[cp,r,roll,xs,pad] => do
      let cp ← checkpoint cp
      let r ← resultData r
      checkPrivateAudit c cp r (← items roll maxRecords hex32) (← items xs maxRecords opening) (← small pad)
      pure [("resultMessage", hex (r.message (cp.digest c.pin)))]
    | "remote-result", .arr #[cp,r,ss] => do
      let cp ← checkpoint cp
      let r ← resultData r
      checkCertifiedResult c cp r (← items ss 4 signer)
      pure [("checkpoint", hex (cp.digest c.pin)), ("turnout", toJson r.count),
        ("yes", toJson r.yes), ("no", toJson (r.count - r.yes))]
    | "remote-prepare", .arr #[vote,n,w,sim] => do
      let b ← prepare c.pin c.key (← choice vote) (← small n) (← small w) (← response sim)
      pure [("ballot", ballotJson b)]
    | "remote-challenge", .arr #[bb,vote,rawNonce] => do
      let b ← ballot bb
      let yes ← choice vote
      let nonce ← small rawNonce
      require (0 < nonce && nonce < q && encryption c.key nonce yes == b.ct &&
        bitOK c.pin c.key b) "opening-mismatch"
      pure [("status", toJson "challenge-matches")]
    | _, _ => throw "invalid-wire"
  return Json.mkObj ([("check", toJson op), ("electionPin", hex c.pin)] ++ fields)

end SafeVote.Wire.ProfileWire
