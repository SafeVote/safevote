import SafeVote.BoundedInput
import SafeVote.Format2.ObserverApproval

/-! Public side of the office approval workflow. Only the calling office can
    sign, name the authorized signer and retain the current file fingerprint. -/
namespace SafeVote.Format2.ObserverApprovalCommand
open Profile
open Lean (Json toJson)

inductive Operation where
  | prepare | attach | inspect
  deriving BEq

structure Request where
  identity : String
  source : String
  office : Bytes
  observer : Option Bytes
  revision : Nat
  previous : String
  fingerprint : String
  payload : Bytes

private def readText (limit : Nat) : PacketReader.Reader String := do
  let some text := String.fromUTF8? (← PacketReader.frame limit) | throw "invalid-wire"
  return text

private def request (operation : Operation) : PacketReader.Reader Request := do
  let identity ← readText 255
  let source ← readText 64
  unless ObserverApproval.validSubject identity source do throw "observer.identity"
  let some office := ObserverApproval.keyBytes (← readText 80) | throw "observer.identity"
  let publicKey ← readText 80
  let observer ← if publicKey.isEmpty then pure none else do
    let some key := ObserverApproval.keyBytes publicKey | throw "observer.identity"
    unless key != office do throw "observer.identity"
    pure (some key)
  let some revision := Log.readDecimal (← PacketReader.frame 16) | throw "invalid-wire"
  let previous ← readText 64
  let fingerprint ← readText 64
  unless fingerprint.isEmpty || ObserverApproval.digestText fingerprint do throw "observer.identity"
  let pinned := operation == .inspect && !fingerprint.isEmpty
  unless observer.isSome || pinned do throw "observer.identity"
  unless pinned || ObserverApproval.validLink revision previous do throw "observer.attestation"
  let payload ← PacketReader.frame (match operation with | .prepare => 0 | .attach => 4096 | .inspect => ObserverApproval.envelopeLimit)
  let cursor ← get
  unless cursor.pos == cursor.input.size do throw "invalid-wire"
  return ⟨identity, source, office, observer, revision, previous, fingerprint, payload⟩

private def base64 (b : Bytes) := String.fromUTF8! (Log.base64 b)

def check (operation : Operation) (pin code : Digest) (input : Bytes) : Check String := do
  require (input.size ≤ 9000) "limits.exceeded"
  let (r, _) ← (request operation).run {input}
  let a ← match operation with
    | .inspect => do
      if !r.fingerprint.isEmpty then
        require (Hash.Sha256.Hex.encode (sha r.payload) == r.fingerprint) "observer.identity"
      let a ← ObserverApproval.reconstruct pin code r.payload
      require (r.identity == a.identity && r.source == a.source && r.office == a.office &&
        r.revision == a.revision && r.observer.all (· == a.observer)) "observer.identity"
      -- A retained exact file fingerprint also binds its predecessor.
      require (r.previous == a.previous || (!r.fingerprint.isEmpty && r.previous.isEmpty)) "observer.attestation"
      pure a
    | .prepare | .attach => do
      require r.fingerprint.isEmpty "invalid-arguments"
      let some observer := r.observer | throw "observer.identity"
      let some armor := String.fromUTF8? r.payload | throw "observer.signature"
      pure ⟨r.identity, r.source, observer, r.office, r.revision, r.previous, armor⟩
  let (statement, envelope) := ObserverApproval.canonical pin code a
  let common := [("statement", toJson (base64 statement))]
  if operation == .prepare then return (Json.mkObj common).compress
  require (envelope.size ≤ ObserverApproval.envelopeLimit) "limits.exceeded"
  ObserverSignature.verifyOffice a.office statement a.armor.toUTF8
  return (Json.mkObj (common ++ [("signature", toJson a.armor), ("approval", toJson (base64 envelope))])).compress

private def pinDigest (s : String) : Option Digest := do
  guard (ObserverApproval.digestText s)
  (DefinitionReport.digest (← Hash.Sha256.Hex.decode? s)).toOption

def command (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  let some (op, pin, code) := (do
    let [operation, "test", p, c] := args | none
    let op ← match operation with
      | "prepare" => some Operation.prepare | "attach" => some .attach | "inspect" => some .inspect
      | _ => none
    return (op, ← pinDigest p, ← pinDigest c))
    | IO.println "refuse invalid-arguments"; return 1
  match check op pin code (← readRequest input 9000) with
  | .ok message => IO.println message; return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

end SafeVote.Format2.ObserverApprovalCommand
