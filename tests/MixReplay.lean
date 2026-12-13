import SafeVote.Format2.MixReplay

/-! Detached proof files under two real guardian signatures. The last case
re-signs an in-range changed response, so the equation checker must refuse it. -/
open SafeVote SafeVote.Profile SafeVote.Format2

private def digest (b : Bytes) : IO Digest := do
  if sz : b.size = 32 then return ⟨b,sz⟩ else throw (IO.userError "expected a digest")

private def fixedDigest (b : UInt8) : Digest := ⟨⟨Array.replicate 32 b⟩, by simp [ByteArray.size]⟩

private def refuse {α : Type} (label why : String) (r : Check α) : IO Unit := do
  match r with
  | .error reason => unless reason == why do throw (IO.userError s!"{label}: expected {why}, got {reason}")
  | .ok _ => throw (IO.userError s!"{label}: accepted")

private def entryWith (entry : LogEntry) (raw : Bytes) : TallyLog.Row :=
  ⟨LogEntry.codec.encode {entry with bodyDigest := ⟨sha raw,Log.sha_size _⟩},raw⟩

private def altered (code : Digest) (s : MixFile.Stage) (body : MixFile.Body) : TallyLog.Row :=
  let msg := MixFile.message code body
  entryWith {s.entry with id := ⟨sha msg,Log.sha_size _⟩, publicFields := MixFile.projection body}
    (MixFile.codec.encode body)

private def attach (entry body out1 out2 proof : Bytes) : MixReplay.Attachment :=
  ⟨⟨entry,body⟩,#[out1,out2],#[⟨0,proof⟩]⟩

def main (args : List String) : IO Unit := do
  let data ← match args with
    | [] => IO.Process.run {cmd := "node", args := #["tests/generate-ceremony.ts","--mix-file"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected an optional fixture file")
  let some (raw :: pin :: _ :: _ :: rest) :=
      data.trimAscii.toString.splitOn "\n" |>.mapM (fun s => Log.readBase64 s.toUTF8)
    | throw (IO.userError "missing definition")
  let (entries,tail) := rest.splitAt 12
  let (bodies,other) := tail.splitAt 12
  let [roll,expected,initial,e0,b0,c0,c1,p0,e1,b1,c2,c3,p1,eb,bb,pb] := other
    | throw (IO.userError "missing mix files")
  let pin ← digest pin
  let d ← IO.ofExcept (Definition.read ⟨1,2,2,1,0,17,false⟩ .test pin raw)
  let ceremony ← IO.ofExcept (Ceremony.replay d ⟨12,6⟩ (entries.map fun e => ⟨e,none⟩) bodies)
  let code := ElectionContext.election pin (← digest roll) ceremony.digest ceremony.keys
  unless code.val == expected do throw (IO.userError "changed election code")
  let a := d.election.authorities
  let scope : ShuffleChain.Scope := ⟨code,fixedDigest 2,fixedDigest 3,ceremony.keys.jointBytes⟩
  let trackers := [fixedDigest 5,fixedDigest 6,fixedDigest 7]
  let first := attach e0 b0 c0 c1 p0
  let last := attach e1 b1 c2 c3 p1
  let changed := attach eb bb c2 c3 pb
  let rows ← IO.ofExcept (MixRow.outputChunk 2 3 ⟨sha initial,Log.sha_size _⟩ initial)
  let prior := rows.toList.map Array.toList
  let run := MixReplay.verify a scope trackers prior
  let out ← IO.ofExcept (run [first,last])
  let auth := MixFile.authenticate a code 3 2
  let s := (← IO.ofExcept (auth first.header)).val
  let t := (← IO.ofExcept (auth last.header)).val
  unless out.final == t.entry.id && t.body.input == s.entry.id && out.chunks.size == 2 do
    throw (IO.userError "wrong statement ID or output chunk order")
  let b := s.body
  let f := b.file
  refuse "legacy verifier" "encoding.shape" (MixRow.authenticate a code ⟨e0,b0,#[c0,c1]⟩)
  refuse "wrong version" "row.unknown-critical" (auth (entryWith {s.entry with version := 1} b0))
  refuse "skippable" "row.unknown-critical" (auth (entryWith {s.entry with critical := false} b0))
  refuse "wrong projection" "row.public" (auth (entryWith {s.entry with publicFields := []} b0))
  refuse "wrong ID" "row.id" (auth (entryWith {s.entry with id := t.entry.id} b0))
  refuse "body digest" "row.body-digest" (auth ⟨e0,b1⟩)
  refuse "changed row count" "tally.input" (auth (altered code s {b with file := {f with count := 2}}))
  refuse "changed width" "tally.input" (auth (altered code s {b with file := {f with width := 1}}))
  refuse "false byte length" "proof.shuffle"
    (auth (altered code s {b with file := {f with length := f.length+1}}))
  refuse "unsigned root" "row.signature"
    (auth (altered code s {b with file := {f with root := t.body.file.root}}))
  refuse "signer substitution" "row.signature" (auth (altered code s {b with mixer := 2}))
  refuse "guardian zero" "row.signature" (auth (altered code s {b with mixer := 0}))
  refuse "matrix budget" "limits.exceeded" (MixFile.authenticate a code 50000 6 first.header)
  refuse "quorum" "tally.mixers" (run [first])
  refuse "wrong tracker order" "tally.input"
    (MixReplay.verify a scope trackers.reverse prior [first,last])
  refuse "incorrect unit" "tally.unit"
    (MixReplay.verify a {scope with unit := fixedDigest 4} trackers prior [first,last])
  refuse "header order before files" "tally.input" (run [{last with proof := #[]},first])
  refuse "missing proof" "invalid-wire" (run [{first with proof := #[]},last])
  refuse "swapped file" "row.body-digest" (run [{first with proof := last.proof},last])
  refuse "trailing proof" "invalid-wire" (run [{first with proof := first.proof ++ last.proof},last])
  refuse "output order" "row.body-digest" (run [{first with outputs := #[c1,c0]},last])
  refuse "substituted matrix" "proof.shuffle"
    (MixReplay.verify a scope trackers prior.reverse [first,last])
  -- Both signed headers, their predecessor link and the changed file's
  -- commitment are genuine. Only the equation check should reject.
  let _ ← IO.ofExcept (MixFile.prepare a code scope.unit trackers 2 [first.header,changed.header])
  let alt := (← IO.ofExcept (auth changed.header)).val
  unless alt.body.file.root.val == Log.leafHash pb && alt.entry.id != t.entry.id do
    throw (IO.userError "changed proof was not independently committed")
  let _ ← IO.ofExcept (ShuffleProof.read 3 2 pb)
  refuse "freshly signed invalid proof" "proof.shuffle" (run [first,changed])
  IO.println "Verified the signed two-stage file chain and rejected a re-signed in-range false response."
