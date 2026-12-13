import SafeVote.Format2.CurveContext
import SafeVote.Format2.Definition
import SafeVote.Format2.LogRow

/-! Replay public test bytes using the two registered contexts. The authorities
come from the pinned draft definitions. The supplied roll and ceremony digests
are test inputs, not a claim of a completed ceremony or witnessed history. -/
namespace CurveRows
open SafeVote SafeVote.Format2 SafeVote.Profile

abbrev Fields := List (String × List Bytes)

structure Context where
  election : Definition.Election
  pin : Digest
  hd : Digest
  rollHead : Digest
  code : Digest
  other : Digest
  otherHd : Digest
  curve : Bool
  joint : Bytes
  share : Bytes
  ceremony : Digest
  fields : Fields

def Context.auth (c : Context) := c.election.authorities

def refused {α} (result : Check α) (code : String) : IO Unit :=
  match result with
  | .ok _ => throw (IO.userError s!"accepted input expected to give {code}")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def expect (fields : Fields) (label : String) : IO (List Bytes) := do
  let [(_,values)] := fields.filter (·.1 == label)
    | throw (IO.userError s!"missing or repeated fixture {label}")
  return values

def Context.get (c : Context) (label : String) := expect c.fields label

def Context.row (c : Context) (name : String) : IO (LogEntry × Bytes) := do
  let [wire,body] ← c.get name | throw (IO.userError s!"expected entry and body for {name}")
  let e ← IO.ofExcept (LogEntry.decodeRow ⟨16,Log.maxEntryBytes⟩ wire)
  unless e.rowType.val == name && e.version == 1 && LogEntry.codec.encode e == wire &&
      e.bodyDigest.val == sha body do throw (IO.userError s!"changed row {name}")
  return (e,body)

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "expected digest")

private def readFields (lines : List String) (suite : SuiteSpec) : IO Fields := do
  let mut result := []
  for line in lines do
    let id :: name :: inputs := line.splitOn " " | throw (IO.userError "malformed row")
    if id == suite.id.val then
      let values ← inputs.mapM fun text => do
        let some b := Log.readBase64 text.toUTF8 | throw (IO.userError "malformed base64")
        pure b
      result := (name,values) :: result
  return result

private def readContext (fields otherFields : Fields) (curve : Bool) : IO Context := do
  let [raw,roll,ceremony,joint,x,y,expected] ← expect fields "context"
    | throw (IO.userError "bad context")
  let [otherRaw,_,_,_,_,_,otherCode] ← expect otherFields "context"
    | throw (IO.userError "bad alternate context")
  let other ← digest otherCode
  let otherPin := ContestProof.digest otherRaw
  let otherHd := ElectionContext.definitionFor (if curve then .int4096 else .p384) otherPin
  let pin := ContestProof.digest raw
  let hr ← digest roll
  let hc ← digest ceremony
  let election ← if curve then do
      let d ← IO.ofExcept (Definition.readCurveDraft pin raw)
      refused (Definition.read Definition.profileCaps .test pin raw) "class.unsupported"
      pure d.election
    else do
      let d ← IO.ofExcept (Definition.read Definition.profileCaps .test pin raw)
      refused (Definition.readCurveDraft pin raw) "class.unsupported"
      pure d.election
  let n := election.authorities.guardians.length
  let hd := ElectionContext.definitionFor (if curve then .p384 else .int4096) pin
  let code ← if curve then do
      let derive := CurveContext.election pin hr hc
      let identity : Bytes := ⟨Array.replicate 49 0⟩
      refused (derive 1 joint [x]) "definition.invalid"
      refused (derive n joint [x]) "ceremony.incomplete"
      refused (derive n identity [x,y]) "ceremony.incomplete"
      refused (derive n (joint.push 0) [x,y]) "suite.element"
      refused (derive n joint [x,y.set! 0 4]) "suite.element"
      let a ← IO.ofExcept (derive n joint [identity,y])
      let b ← IO.ofExcept (derive n joint [y,x])
      unless a.val != expected && b.val != expected do throw (IO.userError "unbound share list")
      IO.ofExcept (derive n joint [x,y])
    else do
      let keys ← IO.ofExcept (ElectionContext.Keys.read n.toUInt64 joint [x,y])
      pure (ElectionContext.election pin hr hc keys)
  unless expected == code.val && code != other do throw (IO.userError "unexpected election code")
  return ⟨election,pin,hd,hr,code,other,otherHd,curve,joint,x,hc,fields⟩

def contexts (path : System.FilePath) : IO (List Context) := do
  let raw ← IO.FS.readBinFile path
  unless Hash.Sha256.Hex.encode (sha raw) == "7e0e27298274f1c5eeb68ba41a31bb4ec00a085d91d06c3b35ea0d1addee0e5b" do
    throw (IO.userError "changed signed row fixtures")
  let some text := String.fromUTF8? raw | throw (IO.userError "invalid text")
  let lines := text.trimAsciiEnd.toString.splitOn "\n"
  let int ← readFields lines .int4096
  let curve ← readFields lines .p384
  let a ← readContext int curve false
  let b ← readContext curve int true
  unless Authorities.codec.encode a.auth == Authorities.codec.encode b.auth && a.rollHead == b.rollHead do
    throw (IO.userError "the comparison must hold the authorities and roll constant")
  return [a,b]

end CurveRows
