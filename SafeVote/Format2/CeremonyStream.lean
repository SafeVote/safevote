import SafeVote.Format2.Ceremony
import SafeVote.Format2.StreamIO
import Lean.Data.Json

/-! Offline replay of the signed integer ceremony, one public entry and
    body at a time. The caller supplies the definition digest independently. -/
namespace SafeVote.Format2.CeremonyStream
open Profile StreamIO

private def fromCheck (result : Check α) : Session α := ExceptT.mk (pure result)

private def budget : Ceremony.Budget := ⟨256, 256⟩

/-- Empty entry and body bytes reach the protocol decoder. A clean EOF at
    an entry boundary means that an entire expected row is missing. -/
private def framed (input : IO.FS.Stream) (empty : String) (keep := true) : Session Bytes := do
  let size := num (← readExact input 4 empty)
  if size > Authorities.maxBytes then throw "limits.exceeded"
  if keep then readExact input size "invalid-wire"
  else
    let mut remaining := size
    while remaining > 0 do
      let chunk := min remaining 65536
      discard <| readExact input chunk "invalid-wire"
      remaining := remaining - chunk
    return .empty

/-- Always consume the declared pairs. Full replay checks the number of
    bodies before any row signature. A missing pair therefore has priority
    over an earlier bad signature. For a complete stream, preserve the
    first protocol error and skip every subsequent decoding and signature. -/
private def scan (input : IO.FS.Stream) (indices : List ι) (start : Check σ)
    (step : σ → ι → LogEntry → Bytes → Check σ) : Session (Check σ) := do
  let mut state := start
  for index in indices do
    let raw ← framed input "ceremony.incomplete" state.isOk
    let decoded := do
      let acc ← state
      let entry ← LogEntry.decode ⟨16, Log.maxEntryBytes⟩ raw
      pure (acc, entry)
    let body ← framed input "invalid-wire" decoded.isOk
    state := do
      let (acc, entry) ← decoded
      step acc index entry body
  return state

private def replay (input : IO.FS.Stream) (pin : Digest) (rowCount : Nat)
    (d : Definition.Checked Definition.profileCaps .test pin raw) : Session Lean.Json := do
  let a := d.election.authorities
  let n := a.guardians.length
  unless Ceremony.within n a.threshold budget do throw "limits.exceeded"
  unless rowCount == n * (n + 1) do throw "ceremony.incomplete"
  match valid : Authorities.validate a with
  | .error reason => throw reason
  | .ok () =>
    let guardians := List.range' 1 n
    let start := (CeremonyKeys.Accumulator.start n.toUInt64 a.threshold budget.maxCells).map
      fun acc => (acc, ([] : List Digest))
    let commits ← scan input guardians start fun (acc, ids) i entry body => do
      let c ← CeremonyCommit.verifyWith 1 pin a valid i.toUInt64 ⟨entry, body⟩
      let next := acc.pushChecked c.body.commitments c.proof.count.1 c.proof.elements
      return (next, entry.id :: ids)
    let shareStart := do
      let (acc, ids) ← commits
      let keys ← acc.finish
      pure (⟨ids.reverse, [], keys⟩ : Ceremony.Exchange)
    let shares ← scan input (CeremonyPairs.pairs n) shareStart fun x (i,j) entry body => do
      let _ ← CeremonyShare.verifyWith 1 pin a valid i.toUInt64 j.toUInt64 ⟨entry,body⟩
      return { x with shares := entry.id :: x.shares }
    let finalStart := shares.map fun x =>
      let exchange := { x with shares := x.shares.reverse }
      (exchange.guardianRecord pin, exchange, ([] : List Digest))
    let finals ← scan input guardians finalStart fun (record, exchange, ids) i entry body => do
      let _ ← CeremonyFinal.verifyWith 1 pin a valid i.toUInt64 record exchange.keys ⟨entry,body⟩
      return (record, exchange, entry.id :: ids)
    unless (← input.read 1).isEmpty do throw "invalid-wire"
    let (record, exchange, ids) ← fromCheck finals
    let digest := Ceremony.ceremonyHash (ElectionContext.definition pin)
      exchange.commits exchange.shares ids.reverse
    let hex := Hash.Sha256.Hex.encode
    return Lean.Json.mkObj [
      ("guardianRecord", Lean.toJson (hex record.val)), ("ceremony", Lean.toJson (hex digest.val)),
      ("jointKey", Lean.toJson (hex exchange.keys.jointBytes)),
      ("shareKeys", Lean.toJson (exchange.keys.shareBytes.map hex))]

private def check (input : IO.FS.Stream) (args : List String) : Session Lean.Json := do
  let ["test", encoded] := args | throw "invalid-arguments"
  unless encoded.utf8ByteSize == 64 do throw "invalid-arguments"
  let some bytes := Hash.Sha256.Hex.decode? encoded | throw "invalid-arguments"
  if size : bytes.size = 32 then
    let pin : Digest := ⟨bytes, size⟩
    unless (← readExact input 4 "invalid-wire") == "SVCS".toUTF8 do throw "invalid-wire"
    let count := num (← readExact input 4 "invalid-wire")
    let raw ← framed input "invalid-wire"
    let d ← fromCheck (Definition.read Definition.profileCaps .test pin raw)
    replay input pin count d
  else throw "invalid-arguments"

def run (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  match ← (check input args).run with
  | .error code => IO.println ("refuse " ++ code); return 1
  | .ok report => IO.println report.compress; return 0

end SafeVote.Format2.CeremonyStream
