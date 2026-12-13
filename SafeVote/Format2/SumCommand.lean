import SafeVote.Format2.SumProducer
import SafeVote.Format2.TestGuardian

/-! Local operator commands. Only the explicit rehearsal command has a
    path to the public fixture keys. External responses never fall back to
    generated ones. None of these commands accepts a live definition. -/
namespace SafeVote.Format2.SumCommand
open SumProducer Profile Cbor
open Lean (toJson)

inductive Operation where
  | prepare | finish | rehearse

def limit : Operation → Nat
  | .finish => 4 + 2 * TallyWire.maxBytes
  | _ => TallyWire.maxBytes

private def rehearse {pin code : Digest} (e : Source pin code) (id : Token) : Check String := do
  let p ← e.prepare id
  let params := e.parameters
  let answers ← p.val.outputs.zipIdx.mapM fun (cs,i) =>
    TestGuardian.produce code params.canvassRoot p.val.shape i params.keys cs
  e.finish id p answers

private def checkWith (readSource : (pin code : Digest) → Bytes → Check (Source pin code))
    (op : Operation) (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  match op with
  | .prepare =>
    let e ← readSource pin code input
    let contests ← e.ids.mapM e.request
    return e.report "contests" (toJson contests)
  | .finish =>
    let (closed,raw) ← TallyReport.pair TallyWire.maxBytes input
    let answers ← responses raw
    let e ← readSource pin code closed
    require (answers.map Prod.fst == e.ids) "tally.rows"
    let rows ← answers.mapM fun (id,ss) => do
      e.finish id (← e.prepare id) ss
    return e.report "statements" (toJson rows)
  | .rehearse =>
    let e ← readSource pin code input
    let rows ← e.ids.mapM (rehearse e)
    return e.report "statements" (toJson rows)

def check := checkWith Source.read

def checkOpen := checkWith Source.readOpen

end SafeVote.Format2.SumCommand
