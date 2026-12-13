import SafeVote.Format2.TallyLog
import WireVectors.Check

/-! Witnessed checkpoint, Merkle proof, lock and close fingerprint controls
    from the same retained two-of-three witness election. -/
namespace WireVectors.Log
open SafeVote SafeVote.Profile SafeVote.Format2

private def checked {α : Type} : Except String α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError s!"log fixture: {code}")

private def unpack {α : Type} (value : Option α) : IO α :=
  match value with
  | some x => pure x
  | none => throw (IO.userError "invalid retained log fixture")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "expected 32-byte fixture pin")

private def flip (b : Bytes) := b.set! 0 (b[0]! ^^^ 1)
private def broken : List Bytes → IO (List Bytes)
  | h :: t => pure (flip h :: t)
  | [] => throw (IO.userError "expected a nonempty Merkle proof")

private def runFile (file : System.FilePath) (pathsOnly : Bool) : IO Unit := do
  let lines ← IO.FS.lines file
  let f ← lines.mapM (fun line => unpack (SafeVote.Log.readBase64 line.toUTF8))
  unless f.size == 36 do throw (IO.userError "unexpected witness fixture")
  let pin ← digest f[0]!
  let code ← digest f[1]!
  let definition ← checked (Format2.Definition.read Format2.Definition.profileCaps .test pin f[2]!)
  let trust := definition.election.authorities.trust
  let base : Lifecycle.Input := ⟨{
    rows := (f.extract 5 15).toList.map fun raw => ⟨raw,none⟩
    ceremonyBodies := (f.extract 15 21).toList
    note := f[29]!, lock := f[3]!, rollHead := f[4]!
    roll := [(f[21]!,f[22]!)]
    ballots := [⟨f[23]!,f[22]!,[f[24]!]⟩] }, [f[25]!,f[26]! ]⟩
  let final : TallyLog.Input := ⟨f[30]!,[⟨f[27]!,f[28]!⟩]⟩
  let verified ← checked (Lifecycle.verify definition code base)

  let note ← unpack (SafeVote.Log.readNote final.note)
  let [intake,first,second] := note.lines | throw (IO.userError "expected two counted witnesses")
  let alternate ← unpack (SafeVote.Log.readNote f[32]!)
  let third ← unpack alternate.lines[1]?
  let unnamed ← unpack (SafeVote.Log.readNote f[35]!)
  let extra ← unpack unnamed.lines[0]?
  let signedNote := fun lines => unpack (SafeVote.Log.printNote {note with lines})
  let verify := trust.verify
  let tip ← WireVectors.accept "checkpoint.good" (verify final.note)
  let _ ← WireVectors.accept "checkpoint.additional-witness"
    (verify (← signedNote [intake,first,second,third]))
  let _ ← WireVectors.accept "checkpoint.unknown-line" (verify (← signedNote (note.lines ++ [extra])))
  WireVectors.refuse "checkpoint.bad-log-line" "log.signature"
    (verify (← signedNote [{intake with signature := flip intake.signature}, first,second]))
  WireVectors.refuse "checkpoint.duplicate-line" "log.signature"
    (verify (← signedNote [intake,first,second,first]))
  WireVectors.refuse "checkpoint.bad-third-witness" "log.signature"
    (verify (← signedNote [intake,first,second,{third with signature := flip third.signature}]))
  WireVectors.refuse "checkpoint.below-quorum" "log.cosignature"
    (verify (← signedNote [intake,first]))

  let anchor := TallyLog.anchor verified
  let _ ← WireVectors.accept "log-root.good" (anchor final)
  WireVectors.refuse "log-root.changed-entry" "log.root"
    (anchor {final with rows := [⟨flip f[27]!,f[28]!⟩]})

  let hashes := (final.entries base).map SafeVote.Log.leafHash
  let index := base.snapshot.rows.length
  let inclusion := SafeVote.Log.inclusionProof index hashes
  let receipt := fun path => trust.receipt f[27]! index path final.note
  let _ ← WireVectors.accept "inclusion.good" (receipt inclusion)
  WireVectors.refuse "inclusion.changed-sibling" "log.inclusion" (receipt (← broken inclusion))
  let prior ← checked (verify base.snapshot.note)
  let consistent := SafeVote.Log.verifyAppend prior.checkpoint tip.checkpoint
  let path := SafeVote.Log.consistencyProof index hashes
  let _ ← WireVectors.accept "consistency.good" (consistent path)
  WireVectors.refuse "consistency.changed-sibling" "log.consistency" (consistent (← broken path))

  if pathsOnly then
    let hex := fun (siblings : List Bytes) => String.join (siblings.map Hash.Sha256.Hex.encode)
    IO.println s!"paths\t{hex inclusion}\t{hex path}"
    return

  let snap := base.snapshot
  let audit := verified.admitted
  let cfg := definition.config (Audit.inputs snap code audit.result) audit.seed
  let locate := fun rows => LockedLog.locate cfg rows true
  let entry ← WireVectors.accept "lock-order.good" (locate snap.rows)
  let i := cfg.ceremony.length
  let a ← unpack snap.rows[i]?
  let b ← unpack snap.rows[i+1]?
  WireVectors.refuse "lock-order.ballot-before-lock" "lock.order"
    (locate (snap.rows.take i ++ [b,a] ++ snap.rows.drop (i+2)))
  let verifyLock := fun pin row => ElectionLock.verify cfg.version cfg.history pin cfg.recordKeys row
  let evidence : ElectionLock.Evidence := ⟨entry,snap.lock⟩
  let lock ← WireVectors.accept "lock.good" (verifyLock code evidence)
  WireVectors.refuse "lock.wrong-code-pin" "lock.code" (verifyLock pin evidence)
  -- The entry's body digest must cover the altered attachment. All signed
  -- statement fields and the original issuer signature remain identical.
  let soleIssuer := ElectionLock.codec.encode {lock.body with reviewerSig := ⟨.empty, by decide⟩}
  WireVectors.refuse "lock.issuer-alone" "lock.signature"
    (verifyLock code ⟨{entry with bodyDigest := ContestProof.digest soleIssuer},soleIssuer⟩)

  -- Independently calculated SHAKE256 over the prefix through the voting
  -- close in witness-quorums.txt, with the entries and attachments of §8.1.
  let expected ← unpack (Hash.Sha256.Hex.decode?
    "5c1b2451df5ad62f45121736d1abd570772e65e2d11372ed6b86a7a05eb1fab644dadfac9c1828c49b157d9c20862fd1")
  let prints := fun value => Lifecycle.checkPrints verified.record.canvass [(.of "shake256-48",value)]
  let _ ← WireVectors.accept "fingerprint.good" (prints expected)
  WireVectors.refuse "fingerprint.changed-digest" "log.fingerprint" (prints (flip expected))

/-- Replay both Merkle proofs against the supplied witnessed election. -/
def runPaths (file : System.FilePath) : IO Unit := runFile file true

def run : IO Unit := runFile "tests/fixtures/witness-quorums.txt" false

end WireVectors.Log
