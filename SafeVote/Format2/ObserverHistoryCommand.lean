import SafeVote.BoundedInput
import SafeVote.Format2.ObserverHistory
import SafeVote.Format2.ObserverNotice
import SafeVote.Format2.PacketReader
import Lean.Data.Json.Parser

/-! Public artifacts for the local OpenSSH observer. The caller keeps the signing
    key and allowed-signers file. Verification consumes the original file bytes. -/
namespace SafeVote.Format2.ObserverHistoryCommand
open Profile PacketReader
open Lean (Json)

private def stringField (limit : Nat) : Reader String := do
  let some value := String.fromUTF8? (← frame limit) | throw "invalid-wire"
  return value

private def names : Reader (String × String) := do
  let identity ← stringField 255
  let source ← stringField 64
  unless ObserverHistory.validName identity 255 "@._+-" &&
      ObserverHistory.validName source 64 "._-" do throw "observer.identity"
  return (identity, source)

private def labels : Reader (String × String × String) := do
  let (identity, source) ← names
  let key ← frame 32
  unless key.size == 32 do throw "invalid-wire"
  return (identity, source, Hash.Sha256.Hex.encode
    (ObserverSignature.trustCode identity.toUTF8 source.toUTF8 key))

private def prepare (pin code : Digest) : Reader Bytes := do
  let (identity, source) ← names
  let collected ← stringField 20
  unless (ObserverTime.unixSeconds collected).isSome do throw "observer.attestation"
  let history ← frame DefinitionWire.maxBytes false
  let x ← liftM <| AdmissionWire.read history
  let checked ← liftM <| AdmissionReport.verify .test pin code x
  return ObserverHistory.encode (ObserverHistory.statementFields pin code identity source collected
    history checked.timeline.checkpoint.checkpoint)

private inductive Delivery where
  | signed | verified | bundled

private def attach (op : Delivery) (pin code : Digest) : Reader Bytes := do
  let trust ← frame 32
  unless trust.size == 32 do throw "invalid-wire"
  let statement ← stringField 2048
  let armor ← stringField 512
  let original ← frame 8192
  let history ← frame DefinitionWire.maxBytes false
  -- Parse only the flat unsigned statement. The public verifier reconstructs
  -- the fields from the signed history and checks every byte of the candidate.
  unless !statement.contains '[' && !(statement.drop 1).contains '{' do throw "invalid-wire"
  let .ok (.obj fields) := Json.parse statement | throw "invalid-wire"
  unless !fields.contains "signature" && ((Json.obj fields).compress ++ "\n") == statement do
    throw "invalid-wire"
  let envelope := ObserverHistory.envelope fields.toList armor
  match op with
  | .signed => unless original.isEmpty do throw "invalid-wire"
  | .verified | .bundled => unless original == envelope do throw "observer.attestation"
  let head := "SVJ1".toUTF8 ++ word envelope.size ++ envelope
  let _ ← liftM <| ObserverHistory.check 0 pin.val code.val (trust ++ head ++ history)
  match op with
  | .signed => return envelope
  | .verified => return "ok\n".toUTF8
  | .bundled => return head

private def digest (text : String) : Option Digest := do
  guard (text.utf8ByteSize == 64)
  let bytes ← Hash.Sha256.Hex.decode? text
  guard (Hash.Sha256.Hex.encode bytes == text)
  (DefinitionReport.digest bytes).toOption

private def request (args : List String) : Option (Nat × Reader Bytes) := do
  let keyLimit := 3 * 4 + 255 + 64 + 32
  if args == ["code"] then
    return (keyLimit, do let (_, _, trust) ← labels; return trust.toUTF8)
  let [op, "test", d, e] := args | none
  let pin ← digest d
  let code ← digest e
  match op with
  | "notice" => return (keyLimit, do
    let (identity, source, trust) ← labels
    return (ObserverNotice.text pin code identity source trust).toUTF8)
  | "prepare" => return (4 * 4 + 255 + 64 + 20 + DefinitionWire.maxBytes, prepare pin code)
  | _ =>
    let delivery ← match op with
      | "sign" => some Delivery.signed
      | "verify" => some .verified
      | "bundle" => some .bundled
      | _ => none
    return (5 * 4 + 32 + 2048 + 512 + 8192 + DefinitionWire.maxBytes, attach delivery pin code)

def run (input : IO.FS.Stream) (args : List String) : IO UInt32 := do
  let some (limit, action) := request args | IO.println "refuse invalid-arguments"; return 1
  let bytes ← SafeVote.readRequest input limit
  if bytes.size > limit then IO.println "refuse limits.exceeded"; return 1
  match action.run {input := bytes} with
  | .ok (reply, cursor) =>
    if cursor.pos != bytes.size then IO.println "refuse invalid-wire"; return 1
    (← IO.getStdout).write reply
    return 0
  | .error reason => IO.println ("refuse " ++ reason); return 1

end SafeVote.Format2.ObserverHistoryCommand
