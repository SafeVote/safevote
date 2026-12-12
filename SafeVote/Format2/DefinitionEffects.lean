import SafeVote.Format2.Definition

/-! # Changes between two complete definition bodies (§§4.9–4.10)

Compare canonical bytes. A change of display order in a style is different
from a change of column order in a contest. The caller separately checks
both full elections, signatures, log position and version links. -/
namespace SafeVote.Format2.DefinitionEffects
open Profile Cbor

structure Contest where
  id : Token
  body : Bytes
  layout : Bytes

private def fieldId : Value → Check Token
  | .array (id :: _) => Definition.token id
  | _ => throw "encoding.shape"

/-- Compare the meaning of a column even when its id is reused.
    The definition reader separately validates the kind and references. -/
private def optionIdentity : Value → Check Value
  | .array [id, .text kind, .array candidates, .array parties, _, _] => do
    let key ← Definition.token id
    return .array [.text key.val, .text kind, .array candidates, .array parties]
  | _ => throw "encoding.shape"

/-- The complete §4.9 tally shape, including the ordered option identities.
    A change of title alone can preserve the earlier ciphertext columns. -/
def contest (v : Value) : Check Contest := do
  let .array [id, _, _, _, variation, votes, _, ranks, range, .array options,
      writeIns, cipher, tally, mix, shuffle, _, _, _] := v | throw "encoding.shape"
  let identities ← options.mapM optionIdentity
  let layout := Value.array [.array identities, writeIns, cipher,
    votes, ranks, range, variation, tally, mix, shuffle]
  return ⟨← Definition.token id, Cbor.encode v, Cbor.encode layout⟩

structure Fields where
  fixed : Bytes
  contests : List Contest

/-- Compare style ids as a set and unit ids as an ordered sequence. Both
    inputs have separately passed the definition's uniqueness checks. -/
def fields : Value → Check Fields
  | .array [fmt, suite, mode, _, metadata, .array units, _, _, .array contests, .array styles,
      authorities, settings, externalIds] => do
    let election ← fieldId metadata
    let us ← units.mapM fieldId
    let ss ← styles.mapM fieldId
    -- An enrollment preview can carry an RP marker without authorizing ballot
    -- assertions. Only the explicit credential declaration freezes its marker.
    let platform : Bool := match settings with
      | .array values => match (values[8]? : Option Value) with
        | some (Value.array kinds) => Definition.hasPlatform kinds
        | _ => false
      | _ => false
    let commitment := if platform then
      [Value.array ((WebAuthnPolicy.externalReferences externalIds).map fun (k,s) =>
        .array [.text k,.text s])] else []
    let fixed := Value.array ([fmt, suite, mode, .text election.val,
      .array (us.map fun u => .text u.val),
      .array (((ss.map Subtype.val).mergeSort).map Value.text), authorities] ++ commitment)
    return ⟨Cbor.encode fixed, ← contests.mapM contest⟩
  | _ => throw "encoding.shape"

inductive Required where
  | unchanged
  | optionalVoid
  | mustVoid
  deriving DecidableEq

def requirement (old : Contest) : Option Contest → Required
  | none => .mustVoid
  | some current =>
    if old.body = current.body then .unchanged
    else if old.layout = current.layout then .optionalVoid else .mustVoid

abbrev Index := Std.TreeMap String Contest
abbrev Effects := List (Token × Token)

def index (cs : List Contest) : Index :=
  cs.foldl (fun acc c => acc.insert c.id.val c) ∅

/-- One decision per changed contest, consuming the old list in order.
    New contests have no earlier parts and cannot have an effect entry. -/
inductive Covers (next : Index) : List Contest → Effects → Prop where
  | nil : Covers next [] []
  | same {c cs es} (eq : requirement c (next.get? c.id.val) = .unchanged)
      (tail : Covers next cs es) : Covers next (c :: cs) es
  | changed {c cs es action} (ne : requirement c (next.get? c.id.val) ≠ .unchanged)
      (safe : action.val = "void" ∨
        (action.val = "count" ∧ requirement c (next.get? c.id.val) = .optionalVoid))
      (tail : Covers next cs es) : Covers next (c :: cs) ((c.id, action) :: es)

def cover (next : Index) (cs : List Contest) (es : Effects) :
    Check (PLift (Covers next cs es)) :=
  match cs with
  | [] => match es with
    | [] => .ok ⟨.nil⟩
    | _ :: _ => .error "amend.contests"
  | c :: rest =>
    if same : requirement c (next.get? c.id.val) = .unchanged then do
      let tail ← cover next rest es
      return ⟨.same same tail.down⟩
    else match es with
      | [] => .error "amend.contests"
      | (key, action) :: more =>
        if eq : key = c.id then
          if safe : action.val = "void" ∨
              (action.val = "count" ∧ requirement c (next.get? c.id.val) = .optionalVoid) then do
            let tail ← cover next rest more
            return ⟨by rw [eq]; exact .changed same safe tail.down⟩
          else .error "amend.contests"
        else .error "amend.contests"

structure Checked (old current : Fields) (effects : Effects) : Prop where
  fixed : old.fixed = current.fixed
  covered : Covers (index current.contests) old.contests effects

def verify (old current : Fields) (es : Effects) : Check (PLift (Checked old current es)) := do
  if fixed : old.fixed = current.fixed then
    let ok ← cover (index current.contests) old.contests es
    return ⟨⟨fixed, ok.down⟩⟩
  else throw "amend.field"

/-- No accepted count instruction can refer to a dropped contest or
    a changed layout. This is about exact shape bytes, without hashing. -/
theorem Covers.count {next : Index} {cs : List Contest} {es : Effects}
    (ok : Covers next cs es) {id action : Token} (mem : (id, action) ∈ es)
    (keep : action.val = "count") :
    ∃ old ∈ cs, old.id = id ∧ ∃ current, next.get? id.val = some current ∧
      old.body ≠ current.body ∧ old.layout = current.layout := by
  induction ok with
  | nil => simp at mem
  | same _ _ ih =>
    obtain ⟨old, inside, eq, rest⟩ := ih mem
    exact ⟨old, List.mem_cons_of_mem _ inside, eq, rest⟩
  | @changed c cs es a _ safe _ ih =>
    rcases List.mem_cons.mp mem with head | tail
    · cases head
      rw [keep] at safe
      have allowed := safe.resolve_left (by decide)
      have eq := allowed.2
      refine ⟨c, List.mem_cons_self .., rfl, ?_⟩
      unfold requirement at eq
      split at eq
      · contradiction
      next current found =>
        split at eq
        · contradiction
        next diff =>
          split at eq
          · exact ⟨current, found, diff, by assumption⟩
          · contradiction
    · obtain ⟨old, inside, eq, rest⟩ := ih tail
      exact ⟨old, List.mem_cons_of_mem _ inside, eq, rest⟩

end SafeVote.Format2.DefinitionEffects
