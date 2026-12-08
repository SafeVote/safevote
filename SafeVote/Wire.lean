import Lean.Data.Json
import SafeVote.Core
import SafeVote.Helios
import SafeVote.ElectionGuard.Context
import SafeVote.Remote

namespace SafeVote.Wire
open Lean

abbrev Decode := Except String
def maxBytes : Nat := 1048576

/-- Bound nesting and token sizes before entering the general JSON parser. v1 uses
    arrays and unescaped ASCII strings exclusively. Counts in requests are decimal strings. -/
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

private def string (j : Json) : Decode String := j.getStr?.mapError (fun _ => "invalid-wire")

private def decimal (j : Json) : Decode Nat := do
  let s ← string j
  if s.isEmpty || (s.length > 1 && s.startsWith "0") || !s.toList.all Char.isDigit then
    throw "invalid-decimal"
  match s.toNat? with
  | some n => return n
  | none => throw "invalid-decimal"

private def items (j : Json) (max : Nat) (decode : Json → Decode α) : Decode (List α) := do
  let .arr xs := j | throw "invalid-wire"
  if xs.size > max then throw "collection-limit"
  return (← xs.mapM decode).toList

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

private def hexBytes (j : Json) : Decode ByteArray := do
  let some bytes := Hash.Sha256.Hex.decode? (← string j) | throw "invalid-hex"
  return bytes

private def hex32 (j : Json) : Decode ByteArray := do
  let bytes ← hexBytes j
  if bytes.size != 32 then throw "invalid-hex"
  return bytes

/-- Canonical 256-byte chunks keep the original v1 token and request bounds. -/
private def hexChunks (j : Json) (max : Nat) : Decode ByteArray := do
  let .arr xs := j | throw "invalid-wire"
  if xs.size > (max + 255) / 256 then throw "collection-limit"
  let mut result := ByteArray.empty
  for h : i in [:xs.size] do
    let chunk ← hexBytes xs[i]
    if chunk.isEmpty || chunk.size > 256 || (i + 1 < xs.size && chunk.size != 256) then
      throw "invalid-chunk"
    result := result ++ chunk
  return result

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

private def dispatch : Json → Decode Json
  | .arr #[.str "safevote-1", .str "tally", m, rs] => do
    let checked ← checkBatch (← manifest m) (← items rs 1024 record)
    return totalsJson (tally checked)
  | .arr #[.str "safevote-1", .str "helios-product", xs, claimed] => do
    let factors ← items xs 1024 ciphertext
    Helios.checkProduct factors (← ciphertext claimed)
    return Json.mkObj [("check", "helios-product"), ("factors", toJson factors.length)]
  | .arr #[.str "safevote-1", .str "eg-context", params, hashes] => do
    let c ← electionGuardContext params hashes
    ElectionGuard.checkContext c
    return Json.mkObj [("check", "eg-context"), ("profile", toJson c.version),
      ("parameterHash", toJson (Hash.Sha256.Hex.encode c.claimedParameterHash)),
      ("baseHash", toJson (Hash.Sha256.Hex.encode c.claimedBaseHash))]
  | .arr #[.str "safevote-1", .str "remote-last-authorized-model", election, rs] => do
    let id ← string election
    let history ← Remote.checkHistory id (← items rs 1024 submission)
    let final := Remote.effective history.submissions
    return Json.mkObj [("check", "remote-last-authorized-model"), ("election", toJson id),
      ("effective", toJson (final.map Remote.Submission.ballot)),
      ("superseded", toJson (history.submissions.length - final.length))]
  | .arr #[.str version, _, _, _] =>
    .error (if version == "safevote-1" then "unknown-operation" else "unknown-version")
  | _ => .error "invalid-wire"

def evaluate (bytes : ByteArray) : Decode Json := do
  lexicalCheck bytes
  let some input := String.fromUTF8? bytes | throw "invalid-wire"
  dispatch (← (Json.parse input).mapError (fun _ => "invalid-wire"))

def render : Decode Json → String
  | .ok v => (Json.mkObj [("version", 1), ("ok", true), ("result", v)]).compress
  | .error e => (Json.mkObj [("version", 1), ("ok", false), ("error", e)]).compress

@[export safevote_lean_limit_v1]
def requestLimit (_ : UInt8) : USize := maxBytes.toUSize

@[export safevote_lean_eval_v1]
def evalBytes (input : ByteArray) : String := render (evaluate input)

end SafeVote.Wire
