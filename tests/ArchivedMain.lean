import SafeVote.BoundedInput
import SafeVote.Wire.Request
import SafeVote.Core
import SafeVote.Helios
import SafeVote.ElectionGuard.Context
import SafeVote.Remote

/-! Test-only JSON driver for the archived reference models. -/
namespace SafeVote.Archive
open Lean SafeVote.Wire

private def contest : Json → Decode Contest
  | .arr #[name, limit, opts] => return ⟨← string name, ← items opts 64 string, ← decimal limit⟩
  | _ => .error "invalid-wire"

private def manifest : Json → Decode Manifest
  | .arr #[name, cs] => return ⟨← string name, ← items cs 32 contest⟩
  | _ => .error "invalid-wire"

private def answer : Json → Decode Answer
  | .arr #[name, choices] => return ⟨← string name, ← items choices 64 string⟩
  | _ => .error "invalid-wire"

private def record : Json → Decode Record
  | .arr #[election, id, kind, answers] => do
    let disposition ← match kind with
      | .str "cast" => pure Disposition.cast
      | .str "challenged" => pure Disposition.challenged
      | _ => throw "invalid-disposition"
    return ⟨← string election, ← string id, disposition, ← items answers 32 answer⟩
  | _ => .error "invalid-wire"

private def ciphertext : Json → Decode Helios.Ciphertext
  | .arr #[a, b] => return ⟨← decimal a, ← decimal b⟩
  | _ => .error "invalid-wire"

private def electionGuardContext : Json → Json → Decode ElectionGuard.Context
  | .arr #[ver, .arr #[p, q, g], n, k, manifestBytes], .arr #[hp, hb] => do
    let group : ElectionGuard.Group := ⟨← hexChunks p 512, ← hex32 q, ← hexChunks g 512⟩
    return ⟨← string ver, group, ← decimal n, ← decimal k,
      ← hexChunks manifestBytes ElectionGuard.maxManifestBytes, ← hex32 hp, ← hex32 hb⟩
  | _, _ => .error "invalid-wire"

private def submission : Json → Decode Remote.Submission
  | .arr #[election, credential, ballot] => return ⟨← string election, ← string credential, ← string ballot⟩
  | _ => .error "invalid-wire"

private def totalsJson (r : Result) : Json := Json.mkObj [
  ("election", toJson r.election), ("cast", toJson r.cast), ("challenged", toJson r.challenged),
  ("contests", toJson (r.contests.map fun c =>
    Json.mkObj [("contest", toJson c.contest), ("counts", toJson c.counts)]))]

private def dispatch : String × Json × Json → Decode Json
  | ("tally", m, rs) => do
    let checked ← checkBatch (← manifest m) (← items rs 1024 record)
    return totalsJson (tally checked)
  | ("helios-product", xs, claimed) => do
    let factors ← items xs 1024 ciphertext
    Helios.checkProduct factors (← ciphertext claimed)
    return Json.mkObj [("check", "helios-product"), ("factors", toJson factors.length)]
  | ("eg-context", params, hashes) => do
    let c ← electionGuardContext params hashes
    ElectionGuard.checkContext c
    return Json.mkObj [("check", "eg-context"), ("profile", toJson c.version),
      ("parameterHash", toJson (Hash.Sha256.Hex.encode c.claimedParameterHash)),
      ("baseHash", toJson (Hash.Sha256.Hex.encode c.claimedBaseHash))]
  | ("remote-last-authorized-model", election, rs) => do
    let id ← string election
    let history ← Remote.checkHistory id (← items rs 1024 submission)
    let final := Remote.effective history.submissions
    return Json.mkObj [("check", "remote-last-authorized-model"), ("election", toJson id),
      ("effective", toJson (final.map Remote.Submission.ballot)),
      ("superseded", toJson (history.submissions.length - final.length))]
  | _ => .error "unknown-operation"

def evaluate (bytes : ByteArray) : Decode Json :=
  (decodeRequest bytes).bind dispatch

end SafeVote.Archive

def main (args : List String) : IO UInt32 := do
  let result ← match args with
    | [] => do
      let bytes ← SafeVote.readRequest (← IO.getStdin) SafeVote.Wire.maxBytes
      pure (SafeVote.Archive.evaluate bytes)
    | _ => pure (.error "invalid-arguments")
  IO.println (SafeVote.Wire.render result)
  return if result.isOk then 0 else 1
