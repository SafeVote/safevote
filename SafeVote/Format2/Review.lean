import SafeVote.Format2.Source
import SafeVote.Format2.AgreementReport
import SafeVote.Log.Recency

/-! # Review two records under an external clock and optional source policy

A reviewer selects the record family, clock and policy. Never infer any of
these from the two records. A successful comparison can report a missed
time window. Only both current witness quorums and, if required, both
current source attestations meet the policy. -/
namespace SafeVote.Format2.Review
open Lean (Json toJson)
open Profile Log.Recency

def maxPolicy := 4191
def maxPacket := TallyWire.maxBytes + Source.overhead
def maxPair := 4 + 2 * maxPacket

structure Policy where
  amended : Bool
  clock : Window
  sources : Option Source.Requests

def readPolicy (raw : Bytes) : Check Policy := do
  require ((raw.size == 29 || raw.size == maxPolicy) &&
    raw.extract 0 4 == "SVR1".toUTF8 && raw[4]! ≤ 1) "invalid-arguments"
  let clock ← window (num (raw.extract 5 13)) (num (raw.extract 13 21)) (num (raw.extract 21 29))
  let request := fun i => Source.Request.mk (raw.extract i (i+2049))
    (raw.extract (i+2049) (i+2081))
  let sources ← if raw.size == maxPolicy then
      some <$> Source.requests (request 29) (request 2110)
    else pure none
  return ⟨raw[4]! == 1,clock,sources⟩

private def hex (bytes : Bytes) := toJson (Hash.Sha256.Hex.encode bytes)

structure Timed where
  json : Json
  met : Bool

private def source (p : Window) {e : Source.Election} {r : Source.Request} {raw : Bytes}
    (d : Source.Delivery e r raw) : Timed :=
  let current := p.lower ≤ d.issued && d.issued ≤ p.upper
  ⟨Json.mkObj [("keyDigest", hex (sha r.key)), ("packetDigest", hex (sha d.packet)),
    ("issuedAt", toJson d.issued), ("inWindow",toJson current)],current⟩

private def assessment (p : Window) (delivery : Option Timed)
    {t : Log.CheckpointTrust} {note : Bytes} {v : Log.Verified}
    (ok : t.verify note = .ok v) : Timed :=
  let a := assess p ok (t.times note v ok)
  ⟨Json.mkObj [("threshold", toJson a.threshold), ("inWindow", toJson a.inWindow),
    ("stale", toJson a.stale), ("future", toJson a.future), ("quorum", toJson a.quorum),
    ("source", delivery.elim Json.null Timed.json)], a.quorum && delivery.all Timed.met⟩

private def render (p : Policy) (left right : Json) (a b : Timed) : String :=
  let policy := Json.mkObj [("now", toJson p.clock.now), ("maxAge", toJson p.clock.maxAge),
    ("futureSkew", toJson p.clock.futureSkew), ("sourcesRequired", toJson p.sources.isSome)]
  (Json.mkObj [("left",left),("right",right),("policy",policy),
    ("assessment",Json.mkObj [("left",a.json),("right",b.json)]),
    ("satisfied",toJson (a.met && b.met))]).compress

private def roles (p : Policy) (a : Authorities.Block) : Check Unit := do
  if let some keys := p.sources then
    let _ ← Source.separate a keys
  return ()

private def compare (p : Policy) (mode : Definition.Mode) (pin code : Digest)
    (left right : Bytes) (a b : Option Timed) : Check String := do
  if p.amended then
    let l ← AmendedTally.read mode pin code left
    let r ← AmendedTally.read mode pin code right
    roles p l.closed.audit.timeline.start.checked.election.authorities
    roles p r.closed.audit.timeline.start.checked.election.authorities
    let _ ← AmendedAgreement.verify l r
    return render p (AgreementReport.amended l) (AgreementReport.amended r)
      (assessment p.clock a l.tally.anchored.signed) (assessment p.clock b r.tally.anchored.signed)
  else
    let l ← TallyReport.read mode pin code left
    let r ← TallyReport.read mode pin code right
    roles p l.definition.election.authorities
    roles p r.definition.election.authorities
    let _ ← Agreement.verify l.tally r.tally
    return render p (AgreementReport.ordinary l) (AgreementReport.ordinary r)
      (assessment p.clock a l.tally.anchored.signed) (assessment p.clock b r.tally.anchored.signed)

def check (mode : UInt32) (definitionPin electionCode policy input : Bytes) : Check String := do
  require (mode ≤ 1) "invalid-arguments"
  let pin ← DefinitionReport.digest definitionPin
  let code ← DefinitionReport.digest electionCode
  let p ← readPolicy policy
  let kind := if mode == 0 then Definition.Mode.test else Definition.Mode.live
  let (left,right) ← TallyReport.pair (if p.sources.isSome then maxPacket else TallyWire.maxBytes) input
  match p.sources with
  | none => compare p kind pin code left right none none
  | some rs =>
    let e : Source.Election := ⟨mode,p.amended,pin,code⟩
    let a ← Source.verify e rs.left left
    let b ← Source.verify e rs.right right
    compare p kind pin code a.packet b.packet (some (source p.clock a)) (some (source p.clock b))

/-- The ABI prepends the pins and a length-framed trusted policy.
    The CLI instead requires the policy as its own argument. -/
@[export safevote_lean_review_v1]
def reply (mode : UInt32) (input : Bytes) : String := Id.run do
  if input.size < 68 then return "refuse invalid-wire"
  if input.size > 68 + maxPolicy + maxPair then return "refuse limits.exceeded"
  let n := HistoryWire.word input 64
  if n > maxPolicy || 68 + n > input.size then return "refuse invalid-arguments"
  match check mode (input.extract 0 32) (input.extract 32 64)
      (input.extract 68 (68+n)) (input.extract (68+n) input.size) with
  | .ok text => return text
  | .error reason => return "refuse " ++ reason

end SafeVote.Format2.Review
