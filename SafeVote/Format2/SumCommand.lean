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

private def rehearse {pin code : Digest} (e : Closed pin code) (id : Token) : Check String := do
  let p ← prepare e id
  let params := Tally.parameters e.verified
  let answers ← p.checked.outputs.zipIdx.mapM fun (cs,i) =>
    TestGuardian.produce code params.canvassRoot p.checked.contest.shape i params.keys cs
  finish e id p answers

def check (op : Operation) (mode : UInt32) (definition election input : Bytes) : Check String := do
  require (mode == 0) "invalid-arguments"
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  match op with
  | .prepare =>
    let e ← SumProducer.read pin code input
    let contests ← (Tally.declared e.definition).mapM (request e)
    return report e "contests" (toJson contests)
  | .finish =>
    let (closed,raw) ← TallyReport.pair TallyWire.maxBytes input
    let answers ← responses raw
    let e ← SumProducer.read pin code closed
    require (answers.map Prod.fst == Tally.declared e.definition) "tally.rows"
    let rows ← answers.mapM fun (id,ss) => do
      finish e id (← prepare e id) ss
    return report e "statements" (toJson rows)
  | .rehearse =>
    let e ← SumProducer.read pin code input
    let rows ← (Tally.declared e.definition).mapM (rehearse e)
    return report e "statements" (toJson rows)

end SafeVote.Format2.SumCommand
