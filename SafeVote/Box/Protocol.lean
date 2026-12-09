import SafeVote.Profile.Wire

/-! Pure checks for the public-revision protocol. All clocks and secret operations
    live in the host. Hashes of JSON cover compact arrays of canonical ASCII strings. -/
namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

def hash (label : String) (payload : Bytes) :=
  sha (("SafeVote/box-1/" ++ label).toUTF8.push 0 ++ payload)

def digest (label : String) (j : Json) := hash label j.compress.toUTF8

def uint (j : Json) : Check Nat := do
  let n ← decimal j
  require (n < 2^32) "range-limit"
  return n

structure Election where
  pin : Bytes
  widths : List Nat
  start : Nat
  stop : Nat
  eligible : Nat
  roll : Bytes
  key : Nat
  slope : Nat
  intake : Bytes
  witnesses : List Bytes
  transport : List Bytes

def Election.shareKey (e : Election) (i : Nat) := mul e.key (power e.slope i)

private def label (j : Json) : Check String := do
  let some s := String.fromUTF8? (← hexBytes j) | throw "invalid-label"
  require (!s.isEmpty && s.trimAscii.toString == s &&
    s.toList.all (fun c => 32 ≤ c.toNat && c.toNat ≤ 126)) "invalid-label"
  return s

private def contest : Json → Check (String × Nat)
  | .arr #[name,opts] => do
    let names ← items opts 31 label
    require (names.length ≥ 2 && decide ("Leave blank" :: names).Nodup) "invalid-options"
    return (← label name, names.length + 1)
  | _ => .error "invalid-contest"

private def coefficient (epoch : Bytes) (i j : Nat) : Json → Check Nat
  | .arr #[value,proof] => do
    let x ← groupPoint value
    let s ← response proof
    require (x != 1 && member x && s.valid) "invalid-coefficient"
    let r := mul (power g s.v) (power x s.c)
    require (s.c == num (hash "knowledge" (epoch ++ word i ++ word j ++ point x ++ point r)) % q)
      "invalid-knowledge-proof"
    return x
  | _ => .error "invalid-coefficient"

def election (expected : Bytes) (config : Json) : Check Election := do
  let .arr #[epoch,title,cs,t0,t1,n,roll,gs,key,ws] := config | throw "invalid-election"
  let pin := digest "config" config
  require (pin == expected) "election-pin-mismatch"
  let epoch ← hex32 epoch
  let _ ← label title
  let contests ← items cs 16 contest
  let widths := contests.map Prod.snd
  require (!widths.isEmpty && widths.sum ≤ 128 && decide (contests.map Prod.fst).Nodup) "invalid-contests"
  let start ← uint t0
  let stop ← uint t1
  let eligible ← uint n
  require (start < stop && 0 < eligible) "invalid-election-bounds"
  let intake ← rsa key
  let witnesses ← items ws 4 rsa
  let keys := intake :: witnesses
  require (witnesses.length == 4 && keys.all rsaKey && decide keys.Nodup) "invalid-election-keys"
  let .arr guardians := gs | throw "invalid-guardians"
  require (guardians.size == 3) "invalid-guardians"
  let mut a := 1
  let mut b := 1
  let mut seen := []
  let mut transport := []
  for guardian in guardians, i in [1:4] do
    let .arr #[k,l,delivery] := guardian | throw "invalid-guardians"
    transport := (← rsa delivery) :: transport
    let x ← coefficient epoch i 0 k
    let y ← coefficient epoch i 1 l
    a := mul a x
    b := mul b y
    seen := x :: y :: seen
  require (transport.all rsaKey && decide (keys ++ transport).Nodup) "invalid-transport-keys"
  let e : Election := ⟨pin, widths, start, stop, eligible, ← hex32 roll, a, b, intake, witnesses, transport⟩
  require (decide seen.Nodup && a != 1 && b != 1 && [1,2,3].all (fun i => e.shareKey i != 1))
    "degenerate-election-key"
  return e

def fromTrust : Json → Check Election
  | .arr #[pin,c] => do election (← hex32 pin) c
  | _ => .error "invalid-trust"

def product (xs : List Cipher) := xs.foldl Cipher.times ⟨1,1⟩

private def checkContest (e : Election) (scope : Bytes) (width : Nat) : Json → Check (List Cipher)
  | .arr #[encoded,proof] => do
    let bits ← items encoded width ballot
    require (bits.length == width) "wrong-contest-size"
    for b in bits, i in [:width] do
      require (bitOK (hash "selection" (scope ++ word i)) e.key b) "invalid-selection-proof"
    let votes := bits.map Ballot.ct
    let ct := product votes
    let s ← response proof
    require s.valid "invalid-contest-proof"
    let t := commitments g e.key ct.a (mul ct.b (power g (q-1))) s
    require (s.c == num (hash "one" (scope ++ digest "vector" encoded ++ t)) % q)
      "invalid-contest-proof"
    return votes
  | _ => .error "invalid-contest"

structure Envelope where
  voter : Nat
  revision : Nat
  tracker : Bytes
  votes : List Cipher

def envelope (e : Election) (j : Json) : Check Envelope := do
  let .arr #[body,sig] := j | throw "invalid-envelope"
  let .arr #[voter,rev,.arr cs] := body | throw "invalid-envelope"
  let key ← rsa voter
  let version ← uint rev
  require (version > 0 && cs.size == e.widths.length) "invalid-ballot-shape"
  let scope := e.pin ++ key ++ word version
  let tracker := hash "cast" (e.pin ++ body.compress.toUTF8)
  require (signatureOK key tracker (← rsa sig)) "invalid-voter-signature"
  let mut votes := #[]
  for c in cs, width in e.widths, i in [:cs.size] do
    votes := votes ++ (← checkContest e (scope ++ word i) width c).toArray
  return ⟨num key, version, tracker, votes.toList⟩

structure Ticket where
  position : Nat
  time : Nat
  tracker : Bytes

def Ticket.message (t : Ticket) (e : Election) :=
  hash "accepted" (e.pin ++ word t.position ++ word t.time ++ t.tracker)

def ticket (e : Election) : Json → Check Ticket
  | .arr #[pin,slot,time,tracker,signature] => do
    let r : Ticket := ⟨← uint slot, ← uint time, ← hex32 tracker⟩
    require (e.pin == (← hex32 pin) && e.start ≤ r.time && r.time < e.stop &&
      signatureOK e.intake (r.message e) (← rsa signature)) "invalid-receipt"
    return r
  | _ => .error "invalid-receipt"

def run (op : String) (trust body : Json) : Check Json := do
  let e ← fromTrust trust
  let fields ← match op with
    | "box-config" => do
      let .arr #[] := body | throw "invalid-wire"
      pure [("key", groupJson e.key), ("slope", groupJson e.slope)]
    | "box-envelope" => do
      let b ← envelope e body
      pure [("tracker", hex b.tracker), ("revision", toJson b.revision)]
    | "box-receipt" => do
      let r ← ticket e body
      pure [("tracker", hex r.tracker), ("position", toJson r.position)]
    | _ => throw "unknown-operation"
  return Json.mkObj ([("check",toJson op), ("electionPin",hex e.pin)] ++ fields)

end SafeVote.Box
