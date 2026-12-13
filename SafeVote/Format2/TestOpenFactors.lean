import SafeVote.Format2.OpenRow
import SafeVote.Format2.TestGuardian

/-! Detached opening shares for the public two-guardian test ceremony. The
caller supplies its checked final stage, election keys and canvass root.
Only the guardians' external row signers hold private signing material. -/
namespace SafeVote.Format2.TestOpenFactors
open Profile Cbor

private def key (i : UInt64) := point (power g (TestGuardian.exponent i))

private def factor (scope : WriteInOpening.Scope) (final : Digest) (seed : Bytes)
    (guardian column : UInt64) (ct : Cipher) : Check Value := do
  let x := TestGuardian.exponent guardian
  let fields := Value.array [.bytes seed,.bytes scope.code.val,.bytes scope.canvassRoot.val,
    .bytes scope.unit.val,.bytes final.val,.uint guardian,.uint scope.row,.uint column,
    ContestProof.ciphertext ct]
  let w := 1 + num (sha ("SafeVote/test/open-factor/v1".toUTF8.push 0 ++ Cbor.encode fields)) % (q-1)
  let d := point (power ct.a x)
  -- A zero challenge reconstructs the nonce commitments used by the protocol.
  let challenge := WriteInOpening.challenge scope column guardian (key guardian) ct
  let c := challenge (d,scalar 0,scalar w)
  let f : SumShares.Factor := (d,scalar c,scalar ((w + q - c*x % q) % q))
  require (SumShares.valid f && (SumShares.response f).c == challenge f) "proof.share"
  return .array [.bytes f.1,.array [.bytes f.2.1,.bytes f.2.2]]

private def makeChunks (code root : Digest) (stage : OpenRow.SuppliedStage) (seed : Bytes)
    (guardian : UInt64) : Check (Array Bytes) := do
  let mut pos := 0
  let mut chunks := #[]
  for part in stage.chunks do
    let mut rows := #[]
    for row in part do
      let scope : WriteInOpening.Scope := ⟨code,root,stage.unit,pos⟩
      let mut values := #[]
      for (a,b) in row, col in [:row.size] do
        require (a.size == 512 && b.size == 512) "suite.element"
        let ct : Cipher := ⟨num a,num b⟩
        require (PublicProof.publicMember ct.a && PublicProof.publicMember ct.b) "suite.element"
        values := values.push (← factor scope stage.final seed guardian col.toUInt64 ct)
      rows := rows.push (.array values.toList)
      pos := pos+1
    chunks := chunks.push (Cbor.encode (.array rows.toList))
  return chunks

private def issue (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (stage : OpenRow.SuppliedStage) (seed : Bytes) (signatures : List Bytes) :
    Check (Except (UInt64 × Bytes) (List OpenRow.Attachment)) := do
  Authorities.validate a
  require (a.guardians.length == 2 && a.threshold == 2 && keys.jointBytes == key 0 &&
    keys.shareBytes == [key 1,key 2]) "ceremony.incomplete"
  require (seed.size == 32) "invalid-randomness"
  require ((signatures.take 3).length ≤ 2 && signatures.all (fun s => s.size == 3405)) "row.signature"
  require (0 < stage.chunks.size && stage.chunks.size ≤ 3 &&
    stage.chunks.all (fun c => 0 < c.size && c.size ≤ 3) &&
    stage.chunks.foldl (fun n c => n+c.size) 0 ≤ 3 &&
    stage.chunks.all (fun c => c.all (fun row => row.size == 2))) "tally.input"
  let mut attachments := #[]
  for i in [1,2] do
    let chunks ← makeChunks code root stage seed i
    let hashes := chunks.toList.map ContestProof.digest
    if h : 1 ≤ hashes.length ∧ hashes.length ≤ headerLimit then
      let body : OpenRow.Body := ⟨stage.unit,i,stage.final,⟨hashes,h⟩,⟨.empty,by decide⟩⟩
      let message := OpenRow.message code body
      let some sig := signatures[i.toNat-1]? | return .error (i,message)
      if hs : sig.size ≤ headerLimit then
        let raw := OpenRow.codec.encode { body with signature := ⟨sig,hs⟩ }
        let entry : LogEntry := ⟨.of "open-row",1,true,ContestProof.digest message,
          ContestProof.digest raw,[.bytes stage.unit.val,.uint i]⟩
        let row : OpenRow.Attachment := ⟨LogEntry.codec.encode entry,raw,chunks⟩
        -- Authenticate the supplied first signature before requesting the second.
        if i == 1 && signatures.length == 1 then
          let _ ← OpenRow.verifyMember a code stage 0 0 row
        attachments := attachments.push row
      else throw "row.oversize"
    else throw "limits.exceeded"
  return .ok attachments.toList

/-- Reuse the same seed on every signing turn for this stage. A pending request
contains one guardian index and the exact bytes to sign with its open-row key. -/
def openings (a : Authorities.Block) (code root : Digest) (keys : ElectionContext.Keys)
    (stage : OpenRow.SuppliedStage) (seed : Bytes) (signatures : List Bytes) :
    Check (Except (UInt64 × Bytes) (List OpenRow.Attachment)) := do
  match ← issue a code root keys stage seed signatures with
  | .error next => return .error next
  | .ok rows =>
    let _ ← OpenRow.verifyTables a code stage rows
    return .ok rows

theorem openings_verified {a code root keys stage seed sigs rows}
    (ok : openings a code root keys stage seed sigs = .ok (.ok rows)) :
    ∃ ts, OpenRow.verifyTables a code stage rows = .ok ts := by
  unfold openings at ok
  obtain ⟨result,_,same⟩ := Checked.bind_ok.mp ok
  cases result with
  | error => cases same
  | ok =>
    obtain ⟨ts,verified,equal⟩ := Checked.bind_ok.mp same
    cases equal
    exact ⟨ts,verified⟩

end SafeVote.Format2.TestOpenFactors
