import SafeVote.Format2.LockedLog

/-! # A bounded first profile of chapter 4

English, flat units, unaffiliated candidates and measures, ordinary marks,
sum tally. Display order never determines encryption order. The containing
definition reader supplies the authority block and checks the raw digest. -/

namespace SafeVote.Format2.Definition
open Profile Cbor

structure Caps where
  contests : Nat
  options : Nat
  columns : Nat
  roll : Nat
  writeInBytes : Nat
  derivations : Nat

inductive Mode where
  | test | live

def Mode.label : Mode → String
  | .test => "test"
  | .live => "live"

inductive Acceptance where
  | auto | reviewed
  deriving DecidableEq

def Acceptance.label : Acceptance → String
  | .auto => "auto"
  | .reviewed => "reviewed"

structure Policy where
  replacement : Admission.Policy
  acceptance : Acceptance
  minimumGroupSize : Nat
  allowed : List Token
  limits : Caps
  rules : List Value

def token (v : Value) : Check Token :=
  (Codec.token.dec v).mapError (fun e => e.code)

private def clean (s : String) : Bool :=
  !s.isEmpty && s.all fun c => c.toNat ≥ 32 && !(127 ≤ c.toNat && c.toNat ≤ 159)

private def name : Value → Check Unit
  | .array [.array [.text "en", .text s]] => require (clean s) "definition.invalid"
  | _ => throw "class.unsupported"

def external : Value → Check Unit
  | .array ids => do
    for v in ids do
      let .array [.text kind, .text value] := v | throw "encoding.shape"
      require (["fips", "ocd-id", "state-level", "local-level", "national-level",
        "other"].contains kind && clean value) "definition.invalid"
  | _ => throw "encoding.shape"

def metadata : Value → Check (UInt64 × UInt64)
  | .array [id, title, .text kind, .text date, .uint start, .uint stop, ext] => do
    let _ ← token id
    name title
    external ext
    require (clean kind && clean date && start < stop) "definition.invalid"
    return (start, stop)
  | _ => throw "encoding.shape"

def rule (key : String) (args : List Value) : Value := .array (.text key :: args)

def policy (caps : Caps) (stop : UInt64) : Value → Check Policy
  | .array [.text replace, .array [], .text accept, .array [], .array [.text "draft-check"],
      .array [.uint 0, .uint 0], .uint mismatch, .array [], .array kinds, .uint minimum,
      .array [.uint pub, .uint archive],
      .array [.uint contests, .uint opts, .uint cols, .uint roll, .uint text], .array []] => do
    let replacement ← match replace with
      | "last-counts" => pure Admission.Policy.lastCounts
      | "none" => pure Admission.Policy.single
      | "reissue" => pure Admission.Policy.reissue
      | _ => throw "definition.invalid"
    let acceptance ← match accept with
      | "auto" => pure Acceptance.auto
      | "reviewed" => pure Acceptance.reviewed
      | _ => throw "definition.invalid"
    require (stop ≤ pub && pub ≤ archive) "definition.invalid"
    require (!kinds.isEmpty && kinds.length ≤ 2) "definition.invalid"
    let allowed ← kinds.mapM token
    require (allowed.all fun k => ["voter-hybrid", "voter-hybrid-prf"].contains k.val)
      "definition.registry"
    require allowed.Nodup "definition.invalid"
    require (contests.toNat ≤ caps.contests && opts.toNat ≤ caps.options &&
      cols.toNat ≤ caps.columns && roll.toNat ≤ caps.roll && text.toNat ≤ caps.writeInBytes)
      "limits.exceeded"
    let limits := [Value.uint contests, .uint opts, .uint cols, .uint roll, .uint text]
    return ⟨replacement, acceptance, minimum.toNat, allowed,
      ⟨contests.toNat, opts.toNat, cols.toNat, roll.toNat, text.toNat, caps.derivations⟩,
      [rule "credential-types" [.array kinds], rule "replacement" [.text replace],
       rule "precedence" [.array []], rule "acceptance" [.text acceptance.label],
       rule "cure-deadline" [.array []], rule "cast-as-intended" [.array [.text "draft-check"]],
       rule "check" [.array [.uint 0, .uint 0]], rule "mismatch-threshold" [.uint mismatch],
       rule "write-in-modes" [.array []], rule "minimum-group-size" [.uint minimum],
       rule "retention" [.array [.uint pub, .uint archive]], rule "limits" [.array limits],
       rule "preset" [.array []]]⟩
  | _ => throw "class.unsupported"

abbrev Ids := Std.TreeSet String

def uniqueIds (ids : List Token) : Check Ids := do
  let mut seen : Ids := {}
  for id in ids do
    require (!seen.contains id.val) "definition.invalid"
    seen := seen.insert id.val
  return seen

def entity : Value → Check Token
  | .array [id, .text kind, title, .array [], ext] => do
    require (clean kind) "definition.invalid"
    name title
    external ext
    token id
  | .array [id, title, .array [], ext] => do
    name title
    external ext
    token id
  | _ => throw "class.unsupported"

def entities (width : Nat) (vs : List Value) : Check (List Token × Ids) := do
  for v in vs do
    let .array fields := v | throw "encoding.shape"
    require (fields.length == width) "encoding.shape"
  let ids ← vs.mapM entity
  return (ids, ← uniqueIds ids)

structure Contest where
  shape : ContestShape
  canonical : List Token
  options : Ids
  summary : Value

private def optionId (kind : String) (candidates : Ids) : Value → Check Token
  | .array [id, .text option, .array refs, .array [], title, ext] => do
    name title
    external ext
    match option, refs with
    | "candidate", [ref] =>
      let candidate ← token ref
      require (kind == "candidate" && candidates.contains candidate.val) "definition.invalid"
    | "choice", [] => require (kind == "measure") "definition.invalid"
    | "blank", [] => pure ()
    | _, _ => throw "class.unsupported"
    token id
  | _ => throw "class.unsupported"

def contest (caps : Caps) (units candidates : Ids) : Value → Check Contest
  | .array [id, .text kind, title, district, .text variation, .uint votes, .uint seats,
      .uint 0, .uint 1, .array options, .array [], .text cipher, .text "sum",
      .array [], .array [], .array [.text counting, .array []], .array [], ext] => do
    let key ← token id
    name title
    external ext
    let unit ← token district
    require (units.contains unit.val && !options.isEmpty && votes ≥ 1) "definition.invalid"
    require (cipher == "dl") "definition.registry"
    require ((kind == "candidate" && seats ≥ 1) || (kind == "measure" && seats == 0))
      "definition.invalid"
    require (["plurality", "n-of-m", "approval"].contains variation && counting == "plurality")
      "class.unsupported"
    let shape : ContestShape := ⟨key, options.length, 1, votes.toNat, false, 0⟩
    require (shape.columns ≤ caps.options && shape.columns ≤ caps.columns &&
      ContestRandomness.cost shape ≤ caps.derivations &&
      ContestRandomness.payloadFloor .int4096 shape ≤ BallotPart.maxBytes) "limits.exceeded"
    let ids ← options.mapM (optionId kind candidates)
    return ⟨shape, ids, ← uniqueIds ids, rule "contest" [id, .text variation, .uint votes,
      .uint seats, .uint 0, .uint 1, .text cipher, .text "sum", .array [], .array [],
      .array [], .array [.text counting, .array []], .array []]⟩
  | _ => throw "class.unsupported"

structure Style where
  ballot : BallotStyle
  units : Ids
  display : Std.TreeMap String (List Token)

def style (caps : Caps) (units : Ids) (contests : List Contest)
    (lookup : Std.TreeMap String Contest) : Value → Check Style
  | .array [id, .array districts, .array [], .array [.text "en"], .array content, ext] => do
    let key ← token id
    external ext
    require (!districts.isEmpty && !content.isEmpty) "definition.invalid"
    let refs ← districts.mapM token
    require (refs.all fun t => units.contains t.val) "definition.invalid"
    let coverage ← uniqueIds refs
    let mut display : Std.TreeMap String (List Token) := {}
    for entry in content do
      let .array [ref, .array options] := entry | throw "encoding.shape"
      let cid ← token ref
      let some c := lookup.get? cid.val | throw "definition.invalid"
      require (!display.contains cid.val && options.length == c.shape.columns) "definition.invalid"
      let ids ← options.mapM token
      let _ ← uniqueIds ids
      require (ids.all fun t => c.options.contains t.val) "definition.invalid"
      display := display.insert cid.val ids
    let ordered := (contests.filter fun c => display.contains c.shape.id.val).map Contest.shape
    require ((ordered.map ContestShape.columns).sum ≤ caps.columns &&
      (ordered.map ContestRandomness.cost).sum ≤ caps.derivations) "limits.exceeded"
    if h : (ordered.map ContestShape.id).Nodup then
      return ⟨⟨key, ordered, h⟩, coverage, display⟩
    else throw "definition.invalid"
  | _ => throw "class.unsupported"

end SafeVote.Format2.Definition
