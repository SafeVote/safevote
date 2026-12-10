import SafeVote.Format2.AmendedAgreement

/-! # A signed response to a reviewer's request for one public packet

The reviewer supplies both operator keys and single-use challenges. The
response supplies neither. This statement binds delivery bytes, not the
election result. The enclosed packet must still undergo a full replay. -/

namespace SafeVote.Format2.Source
open Profile

structure Request where
  key : Bytes
  challenge : Bytes

def Request.components (r : Request) : List Bytes :=
  [Credential.mlKey r.key, Credential.ecKey r.key]

def Request.valid (r : Request) : Bool :=
  r.key.size == Log.checkpointScheme.keySize && Credential.validPoint r.key &&
    r.challenge.size == 32 && r.challenge != fixed 32 0

structure Requests where
  left : Request
  right : Request
  leftOK : left.valid = true
  rightOK : right.valid = true
  different : left.challenge ≠ right.challenge
  separate : ∀ k ∈ left.components, k ∉ right.components

def requests (left right : Request) : Check Requests := do
  if a : left.valid = true then
    if b : right.valid = true then
      if c : left.challenge ≠ right.challenge then
        if d : ∀ k ∈ left.components, k ∉ right.components then
          return ⟨left,right,a,b,c,d⟩
  throw "source.policy"

def context := "sv2/mldsa65-p384/source".toUTF8

structure Election where
  mode : UInt32
  amended : Bool
  pin : Digest
  code : Digest

def message (e : Election) (r : Request) (issued : Nat) (packet : Bytes) : Bytes :=
  ("sv2/source/v1".toUTF8.push 0).push e.mode.toUInt8 ++
  fixed 1 (if e.amended then 1 else 0) ++ e.pin.val ++ e.code.val ++
  sha r.key ++ r.challenge ++ fixed 8 issued ++ fixed 4 packet.size ++ sha packet

def overhead : Nat := 12 + Log.checkpointScheme.signatureSize

structure Delivery (e : Election) (r : Request) (raw : Bytes) where
  packet : Bytes
  issued : Nat
  exactPacket : packet = raw.extract overhead raw.size
  exactTime : issued = num (raw.extract 4 12)
  bounded : issued ≤ Log.maxNumber
  verified : Sig.verify (.composite Log.checkpointAlgorithm) r.key
    (message e r issued packet) (raw.extract 12 overhead) context = true

def verify (e : Election) (r : Request) (raw : Bytes) : Check (Delivery e r raw) := do
  require (raw.size ≤ overhead + TallyWire.maxBytes) "limits.exceeded"
  require (raw.size > overhead && raw.extract 0 4 == "SVS1".toUTF8) "source.wire"
  let packet := raw.extract overhead raw.size
  let issued := num (raw.extract 4 12)
  if time : issued ≤ Log.maxNumber then
    if signed : Sig.verify (.composite Log.checkpointAlgorithm) r.key
        (message e r issued packet) (raw.extract 12 overhead) context = true then
      return ⟨packet,issued,rfl,rfl,time,signed⟩
    throw "source.signature"
  throw "source.time"

/-- Even different complete keys may reuse one component. Check both
    against every official signing role in the locked definition. -/
def separate (a : Authorities.Block) (rs : Requests) :
    Check (PLift (∀ k ∈ rs.left.components ++ rs.right.components, k ∉ a.components)) :=
  if ok : ∀ k ∈ rs.left.components ++ rs.right.components, k ∉ a.components then .ok ⟨ok⟩
  else .error "source.role"

end SafeVote.Format2.Source
