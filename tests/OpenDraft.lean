import SafeVote.Format2.OpenDraft
import SafeVote.Format2.PrivateDraft

/-! One local synthetic voter, one signing request. Pins, credential, witnessed
    history and choice arrive on stdin. The seed never leaves this process.
    Closing stdin after review discards the draft. -/
namespace OpenDraftVoter
open SafeVote SafeVote.Format2 Profile

private abbrev VoterIO := ExceptT String IO

private def readExact (input : IO.FS.Stream) (size : Nat) : VoterIO Bytes := do
  let mut bytes := ByteArray.emptyWithCapacity size
  while bytes.size < size do
    let chunk ← input.read (min 65536 (size - bytes.size)).toUSize
    if chunk.isEmpty then throw "invalid-wire"
    bytes := bytes ++ chunk
  return bytes

private def field (input : IO.FS.Stream) (limit : Nat) : VoterIO Bytes := do
  let size := num (← readExact input 4)
  if size > limit then throw "limits.exceeded"
  readExact input size

private def review (definition election voter credential history choice seed : Bytes) :
    Check (Bytes × (Bytes → Check Bytes)) := do
  let pin ← DefinitionReport.digest definition
  let code ← DefinitionReport.digest election
  let handle ← DefinitionReport.digest voter
  let v ← OpenAdmission.check pin code (← AdmissionWire.read history)
  let a ← OpenDraft.authorize v handle credential
  let selected : List Cbor.Token ← match num choice with
    | 0 => pure []
    | 1 => pure [.of "yes"]
    | 2 => pure [.of "no"]
    | _ => throw "invalid-wire"
  let marks ← DraftChoices.align v.definition.election
    (Definition.parse_marks v.definition.parsed).1 a.snapshot.style.contests [(.of "city", selected)]
  if h : seed.size = 32 then
    let d ← OpenDraft.prepare a ⟨seed,h⟩ marks.val
    let request := (DraftBallot.tracker d).val ++ DraftBallot.signingInput d
    return (request, fun signature => do
      let candidate ← OpenDraft.finish a d signature
      return PrivateDraft.submission ⟨candidate.entry, candidate.header, candidate.body⟩)
  else throw "invalid-wire"

private def run : VoterIO Unit := do
  let input ← IO.getStdin
  let output ← IO.getStdout
  let pin ← readExact input 32
  let code ← readExact input 32
  let handle ← readExact input 32
  let credential ← field input headerLimit
  let history ← field input DefinitionWire.maxBytes
  let choice ← readExact input 1
  let seed ← IO.getRandomBytes 32
  let (request, finish) ← liftExcept (review pin code handle credential history choice seed)
  output.write (fixed 4 request.size ++ request)
  output.flush
  let first ← input.read 1
  if first.isEmpty then return
  let size := num (first ++ (← readExact input 3))
  if size != 3405 then throw "invalid-wire"
  let signature ← readExact input size
  unless (← input.read 1).isEmpty do throw "invalid-wire"
  output.write (← liftExcept (finish signature))
  output.flush

def execute (args : List String) : IO UInt32 := do
  let result ← if args.isEmpty then run.run else pure (.error "invalid-arguments")
  match result with
  | .ok () => return 0
  | .error code =>
    (← IO.getStderr).putStrLn ("refuse " ++ code)
    return 1

end OpenDraftVoter

def main := OpenDraftVoter.execute
