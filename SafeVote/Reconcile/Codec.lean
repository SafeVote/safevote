import SafeVote.Reconcile
import SafeVote.JsonDecode

/-! Isolated private format. No dispatch through the public ballot or recount API. -/
namespace SafeVote.Reconcile.Codec
open Lean SafeVote.JsonDecode

def maxBytes : Nat := 1048576

/-- Bound nesting and token sizes before entering the JSON parser. The input
    contains only arrays and unescaped ASCII strings, including decimal counts. -/
private def lexicalCheck (bs : ByteArray) : Decode Unit := do
  if bs.size > maxBytes then throw "request-limit"
  let mut quoted := false
  let mut depth := 0
  let mut length := 0
  for b in bs do
    if b == 34 then
      quoted := !quoted
      length := 0
    else if quoted then
      if !((b >= 65 && b <= 90) || (b >= 97 && b <= 122) || (b >= 48 && b <= 57) ||
           b == 45 || b == 46 || b == 95) then throw "invalid-wire"
      length := length + 1
      if length > 617 then throw "token-limit"
    else if b == 91 then
      depth := depth + 1
      if depth > 12 then throw "depth-limit"
    else if b == 93 then
      if depth == 0 then throw "invalid-wire"
      depth := depth - 1
    else if !(b == 44 || b == 32 || b == 9 || b == 10 || b == 13) then
      throw "invalid-wire"
  if quoted || depth != 0 then throw "invalid-wire"

def render : Decode Json → String
  | .ok v => (Json.mkObj [("version", 1), ("ok", true), ("result", v)]).compress
  | .error e => (Json.mkObj [("version", 1), ("ok", false), ("error", e)]).compress

private def channel : Json → Decode Channel
  | .str name => match Channel.parse name with
    | some c => .ok c
    | none => .error "unknown-channel"
  | _ => .error "unknown-channel"

private def voter : Json → Decode Elector
  | .arr #[person,district,style,status] => do
    let active ← match status with
      | .str "eligible" => pure true
      | .str "withdrawn" => pure false
      | _ => throw "unknown-eligibility"
    return ⟨← string person, ← string district, ← string style, active⟩
  | _ => .error "invalid-elector"

private def grant : Json → Decode Grant
  | .arr #[token,person,c,start,stop] => do
    return ⟨← string token, ← string person, ← channel c, ← decimal start, ← decimal stop⟩
  | _ => .error "invalid-grant"

private def plan : Json → Decode Plan
  | .arr #[election,policy,start,stop,order,reviewers,roll,grants] => do
    return ⟨← string election, ← string policy, ← decimal start, ← decimal stop,
      ← items order 5 channel, ← items reviewers 32 string, ← items roll 256 voter,
      ← items grants 1024 grant⟩
  | _ => .error "invalid-plan"

private def row : Json → Decode Return
  | .arr #[election,id,person,district,style,c,token,epoch,serial,received] => do
    return ⟨← string election, ← string id, ← string person, ← string district, ← string style,
      ← channel c, ← string token, ← decimal epoch, ← decimal serial, ← decimal received⟩
  | _ => .error "invalid-return"

private def review : Json → Decode Review
  | .arr #[election,ballot,person,reviewer,verdict,reason] => do
    let approve ← match verdict with
      | .str "accept" => pure true
      | .str "reject" => pure false
      | _ => throw "unknown-verdict"
    return ⟨← string election, ← string ballot, ← string person, ← string reviewer,
      approve, ← string reason⟩
  | _ => .error "invalid-review"

private def label : Disposition → String
  | .effective => "effective"
  | .superseded => "superseded"
  | .otherChannel => "channel-precedence"
  | .provisionalRejected => "provisional-rejected"

private def digest (name : String) (j : Json) : String :=
  Hash.Sha256.Hex.encode (Hash.Sha256.sha256
    (("SafeVote/reconcile-1/" ++ name).toUTF8.push 0 ++ j.compress.toUTF8)).bytes

private def report (b : Batch) : Json :=
  let selected := effective b
  let decision := disposition b
  let decisions := b.rows.map fun r =>
    let winner := selected.find? (fun t => t.person == r.person)
    Json.arr #[toJson r.id, toJson (label (decision r)), toJson (winner.map Return.id)]
  Json.mkObj [("check", toJson "private-reconciliation"), ("election", toJson b.plan.election),
    ("policy", toJson b.plan.policy), ("effective", toJson (selected.map Return.id)),
    ("decisions", toJson decisions)]

/-- Apply the private wire limits to the entire supplied document before parsing. -/
def readJson (bytes : ByteArray) : Decode Json := do
  lexicalCheck bytes
  let some input := String.fromUTF8? bytes | throw "invalid-wire"
  (Json.parse input).mapError (fun _ => "invalid-wire")

private structure Request where
  base : Json
  inventory : Json
  reviews : Json
  planPin : String
  inventoryPin : String
  reviewPin : String

private def request (input : Json) : Decode Request := do
  let .arr #[.str "sv-reconcile-1",base,xs,rs] := input | throw "invalid-wire"
  let p := digest "plan" base
  let i := digest "inventory" (.arr #[toJson p,xs])
  let d := digest "adjudication" (.arr #[toJson i,rs])
  return ⟨base, xs, rs, p, i, d⟩

private def Request.checked (r : Request) (planPin inventoryPin reviewPin : String) :
    Decode Batch := do
  if planPin != r.planPin then throw "plan-mismatch"
  if inventoryPin != r.inventoryPin then throw "inventory-mismatch"
  if reviewPin != r.reviewPin then throw "adjudication-mismatch"
  check (← plan r.base) (← items r.inventory 512 row) (← items r.reviews 1024 review)

/-- Read the reconciliation request within a lexically checked private document. -/
def readBatchValue (planPin inventoryPin reviewPin : String) (input : Json) : Decode Batch := do
  (← request input).checked planPin inventoryPin reviewPin

/-- A custodian can calculate commitments without having a valid case. Checking
    requires three separately trusted, ordered digests. Never infer trust from pins mode. -/
def evaluate (args : List String) (bytes : ByteArray) : Decode Json := do
  let r ← request (← readJson bytes)
  match args with
  | ["pins"] => return Json.mkObj [("plan",toJson r.planPin), ("inventory",toJson r.inventoryPin),
      ("adjudication",toJson r.reviewPin)]
  | ["check",p,i,d] => return report (← r.checked p i d)
  | _ => throw "expected-pins-or-check-with-three-digests"

end SafeVote.Reconcile.Codec
