import SafeVote.Format2.VerifiedWindow
import SafeVote.Format2.PrivateDraft
import SafeVote.Format2.Submission

/-! Reproduce a signed public fixture from the witnessed prefix immediately
    before its last ballot. The seed and marks are synthetic and public. -/
open SafeVote SafeVote.Format2 SafeVote.Profile

private def unwrap {α} : Check α → IO α
  | .ok value => pure value
  | .error code => throw (IO.userError code)

private def refused {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"expected {wanted}, got success")
  | .error code => unless code == wanted do throw (IO.userError s!"expected {wanted}, got {code}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b, h⟩
  throw (IO.userError "invalid digest")

private def seed : Nonce.Seed := ⟨⟨Array.replicate 32 2⟩, by simp [ByteArray.size]⟩

private def fixture (path : String) (minimum : Nat := 64) : IO (Nat → Bytes) := do
  let lines ← IO.FS.lines path
  let fields ← lines.mapM fun s => do
    let some bytes := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure bytes
  unless fields.size ≥ minimum do throw (IO.userError "missing signed fixture fields")
  return fun i : Nat => fields[i]!

private def named (state : Digest) (style contest : String) (selected : List String) : Bytes :=
  Cbor.encode (.array [.text "sv2/private-choices/1", .bytes state.val, .text style,
    .array [.array [.text contest, .array (selected.map Cbor.Value.text)]]])

private def selections (presentation : Bytes) (rows : List (String × List String)) : Bytes :=
  let view := Hash.Sha256.Hex.encode (sha presentation)
  (Lean.Json.arr #[.str "sv2/select/1", .str view, Lean.toJson rows]).compress.toUTF8

private def checkOrdering : IO Unit := do
  let f ← fixture "tests/fixtures/districts.txt"
  let d ← unwrap (Definition.read DefinitionTimeline.limits .test (← digest (f 1)) (f 0))
  let [west, east] := d.election.styles | throw (IO.userError "expected two styles")
  let state ← digest (f 1)
  let rows := [("library", []), ("city", ["yes"])]
  let input ← unwrap (DraftSelection.read (selections (f 0) rows))
  let packet ← unwrap (DraftSelection.encode west state input.rows)
  let decoded ← unwrap (ChoiceWire.read packet)
  unless decoded.choices.map (fun r => (r.1.val, r.2.map Subtype.val)) == rows.reverse do
    throw (IO.userError "interactive selection changed the named rows")
  refused (DraftSelection.encode west state input.rows.reverse) "ballot.style"
  refused (DraftSelection.encode east state input.rows) "ballot.style"
  refused (DraftSelection.encode west state (input.rows ++ input.rows)) "ballot.style"
  let [library, city] ← unwrap (DraftPresentation.contests d.election west)
    | throw (IO.userError "wrong West contests")
  let [only] ← unwrap (DraftPresentation.contests d.election east)
    | throw (IO.userError "wrong East contests")
  unless library.getObjValD "id" == .str "library" && library.getObjValD "canonicalIndex" == .num 1 &&
      city.getObjValD "id" == .str "city" && city.getObjValD "canonicalIndex" == .num 0 &&
      only.getObjValD "id" == .str "city" && only.getObjValD "canonicalIndex" == .num 0 do
    throw (IO.userError "contest display order or district coverage changed")

private def checkMeasure (raw : Bytes) (title : String) (first second : Nat) : IO Unit := do
  let some text := String.fromUTF8? raw | throw (IO.userError "presentation UTF-8")
  let j ← unwrap (Lean.Json.parse text)
  let .arr #[city] := j.getObjValD "contests" | throw (IO.userError "contest count")
  let .arr #[no, yes] := city.getObjValD "options" | throw (IO.userError "option count")
  unless city.getObjValD "title" == .str title &&
      no.getObjValD "id" == .str "no" && no.getObjValD "canonicalIndex" == Lean.toJson first &&
      yes.getObjValD "id" == .str "yes" && yes.getObjValD "canonicalIndex" == Lean.toJson second do
    throw (IO.userError "presentation differs from signed amendment")

private def checkReissue : IO Unit := do
  let f ← fixture "tests/fixtures/practice-reissue.txt" 7
  let pin ← digest (f 0)
  let code ← digest (f 1)
  let voter ← digest (f 2)
  let old ← unwrap (AdmissionReport.verify .test pin code (← unwrap (AdmissionWire.read (f 5))))
  let next ← unwrap (AdmissionReport.verify .test pin code (← unwrap (AdmissionWire.read (f 6))))
  let oldTime ← unwrap (AdmissionWindow.fromChecked old)
  let newTime ← unwrap (AdmissionWindow.fromChecked next)
  unless oldTime.opens == 10 && oldTime.closes == 20 &&
      newTime.opens == oldTime.opens && newTime.closes == oldTime.closes do
    throw (IO.userError "credential reissue changed the voting interval")
  let before ← unwrap (AuthenticatedDraft.authorize old voter (f 3))
  let after ← unwrap (AuthenticatedDraft.authorize next voter (f 4))
  refused (AuthenticatedDraft.authorize next voter (f 3)) "row.body-digest"
  refused (AuthenticatedDraft.authorize old voter (f 4)) "row.body-digest"
  refused (DraftRefresh.replacementView before before) "ballot.credential"
  refused (DraftRefresh.replacementView after before) "log.consistency"
  let changed ← unwrap (DraftRefresh.replacementView before after)
  unless changed.val == (← unwrap (DraftPresentation.render after)) do
    throw (IO.userError "wrong replacement ballot")
  let shown ← unwrap (DraftPresentation.render before)
  let answer ← unwrap (DraftSelection.read (selections shown [("city", ["yes"])]))
  refused (DraftSelection.packet after answer) "ballot.state"

-- Call the actual private export without the C argument guard. Each case
-- also has a bad pin, so a malformed envelope must win before authorization.
private def checkSelectOrder : IO Unit := do
  let empty := ByteArray.empty
  let check := fun (entropy raw : Bytes) (reason : String) => do
    let (reply, token) ← PrivateDraft.select empty empty empty empty entropy raw empty
    unless token.isNone && reply == ("refuse " ++ reason).toUTF8 do
      throw (IO.userError s!"expected a token-free {reason} refusal")
  let cap := ChoiceWire.maxBytes
  check empty (zeros (cap + 1)) "limits.exceeded"
  check empty (zeros cap) "invalid-arguments"
  check (zeros 32) (zeros cap) "invalid-wire"
  check (zeros 32) (selections empty [("city", ["yes"])]) "invalid-arguments"

/-- Check the named-column decision independently of the contest's vote
    limit. The sum criterion assumes distinct canonical identifiers. -/
private def checkColumns : IO Unit := do
  let ids : List Cbor.Token := [.of "option-a", .of "option-ab", .of "option-b", .of "option-z"]
  let names := Cbor.Token.of "option" :: ids
  -- All 781 lists of length 0–4, including an unknown prefix alongside
  -- repeated known options, and every ordering of all four known options.
  let mut samples : List (List Cbor.Token) := [[]]
  for _ in [:4] do
    samples := [] :: names.flatMap fun name => samples.map (name :: ·)
  unless samples.length == 781 do throw (IO.userError "incomplete selection matrix")
  for canonical in [[], ids.take 1, ids.take 2, ids, ids.reverse] do
    unless decide canonical.Nodup do throw (IO.userError "invalid canonical fixture")
    for selected in samples do
      let marks := DraftChoices.columns canonical selected
      let expected := canonical.map fun id => if selected.contains id then 1 else 0
      unless marks == expected do
        throw (IO.userError "named columns disagree with membership")
      let distinct := decide selected.Nodup
      let known := selected.all fun id => canonical.contains id
      unless (marks.sum == selected.length) == (distinct && known) do
        throw (IO.userError "column sum disagrees with distinct known names")

def main : IO Unit := do
  checkColumns
  checkSelectOrder
  checkReissue
  checkOrdering
  let f ← fixture "tests/fixtures/amended-audit.txt"
  let pin ← digest (f 1)
  let code ← digest (f 2)
  let handle := (← unwrap (Roll.readLeaf (f 4))).handle
  let credentialBody := f 5
  let makeInput := fun (f : Nat → Bytes) (count note : Nat) =>
    let roll := [(f 4, f 31), (f 33, f 34), (f 35, f 36)]
    let ballots : List LockedLog.Earlier :=
      [⟨f 30, f 31, [f 32]⟩, ⟨f 37, f 36, [f 38]⟩, ⟨f 8, f 5, [f 28]⟩]
    let rows := (List.range count).map fun i =>
      RollPrefix.Row.mk (f (9+i)) (if i == 11 then some (f 29, f 5) else none)
    let rules : DefinitionWire.Input := ⟨f 0, f 3, f 7, f note, [], rows.map RollPrefix.Row.raw,
      [22,23,24,25,26,27].map f, (if count == 8 then [] else [(f 39, f 40), (f 41, f 42)])⟩
    AdmissionWire.Input.mk rules rows roll (ballots.take (if count == 8 then 1 else if count == 13 then 3 else 2))
  let input := makeInput f
  -- West has already voted. A definition change alone cannot reopen the slot.
  let prior ← unwrap (AdmissionReport.verify .test pin code (input 11 46))
  refused (AdmissionWindow.fromChecked prior) "class.unsupported"
  refused (AuthenticatedDraft.authorize prior handle (f 31)) "ballot.replacement"
  refused (AuthenticatedDraft.authorize prior handle credentialBody) "row.body-digest"

  -- The next signed row replaces the credential and voids the earlier ballot.
  let v ← unwrap (AdmissionReport.verify .test pin code (input 12 47))
  refused (AuthenticatedDraft.authorize v handle (f 31)) "row.body-digest"
  refused (AuthenticatedDraft.authorize v (← digest (zeros 32)) credentialBody) "ballot.handle"
  let a ← unwrap (AuthenticatedDraft.authorize v handle credentialBody)
  -- West displays "no" first at both positions. The amendment changes
  -- the definition order underneath it. A named yes must move columns.
  let initial ← unwrap (AdmissionReport.verify .test pin code (input 8 43))
  let quiet := (← unwrap (Roll.readLeaf (f 33))).handle
  let before ← unwrap (AuthenticatedDraft.authorize initial quiet (f 34))
  checkMeasure (← unwrap (DraftPresentation.render before)) "Measure" 1 0
  checkMeasure (← unwrap (DraftPresentation.render a)) "Corrected measure" 0 1
  let oldYes := named before.snapshot.binding.amendment "west" "city" ["yes"]
  let state := a.snapshot.binding.amendment
  let select := named state "west" "city"
  let yes := select ["yes"]
  let view ← unwrap (DraftPresentation.render a)
  let priorView ← unwrap (DraftPresentation.render before)
  let rows := [("city", ["yes"])]
  let revised ← unwrap (AuthenticatedDraft.authorize prior quiet (f 34))
  unless (← unwrap (DraftRefresh.compare before before)).val == priorView do
    throw (IO.userError "unchanged history changed the presentation")
  checkMeasure (← unwrap (DraftRefresh.compare before revised)).val "Corrected measure" 0 1
  refused (DraftRefresh.compare revised before) "log.consistency"
  let original ← unwrap (DraftSelection.read (selections priorView rows))
  refused (DraftSelection.packet revised original) "ballot.state"
  let chosen ← unwrap (DraftSelection.read (selections view rows))
  unless (← unwrap (DraftSelection.packet a chosen)) == yes do
    throw (IO.userError "interactive choices differ from canonical packet")
  refused (DraftSelection.packet before chosen) "ballot.state"
  for changed in [view.push 0, priorView] do
    let stale ← unwrap (DraftSelection.read (selections changed rows))
    refused (DraftSelection.packet a stale) "ballot.state"
  for selected in [[], ["no"], ["yes","no"], ["absent"]] do
    let r ← unwrap (DraftSelection.read (selections view [("city", selected)]))
    let packet ← unwrap (DraftSelection.packet a r)
    unless packet == select selected do throw (IO.userError "interactive names changed")
    if selected.length > 1 then refused (DraftChoices.resolve a packet) "ballot.overvote"
    else if selected == ["absent"] then refused (DraftChoices.resolve a packet) "ballot.option"
  for bad in [selections view [], selections view [("city", ["bad/token"])],
      selections view [("city", [""])], (selections view rows).push 32,
      "[[[[[]]]]]".toUTF8, "123456789e9999999".toUTF8, zeros 64] do
    refused (DraftSelection.read bad) "invalid-wire"
  refused (DraftSelection.read (zeros (ChoiceWire.maxBytes+1))) "limits.exceeded"
  let long := String.ofList (List.replicate 64 'x')
  let many := (long, List.replicate 1024 long)
  let maxRows := many :: many :: List.replicate 254 (long, [])
  let large ← unwrap (DraftSelection.read (selections view maxRows))
  unless large.rows.length == 256 do throw (IO.userError "interactive bound changed")
  unless (← unwrap (DraftChoices.resolve before oldYes)).marks == [[1,0]] &&
      (← unwrap (DraftChoices.resolve a yes)).marks == [[0,1]] &&
      (← unwrap (DraftChoices.resolve a (select ["no"]))).marks == [[1,0]] &&
      (← unwrap (DraftChoices.resolve a (select []))).marks == [[0,0]] do
    throw (IO.userError "named marks used display positions")
  refused (DraftChoices.resolve a oldYes) "ballot.state"
  refused (DraftChoices.resolve a (named state "east" "city" ["yes"])) "ballot.style"
  refused (DraftChoices.resolve a (named state "west" "library" [])) "ballot.style"
  refused (DraftChoices.resolve a (select ["absent"])) "ballot.option"
  for options in [["yes","no"], ["yes","yes"], ["yes","absent"]] do
    refused (DraftChoices.resolve a (select options)) "ballot.overvote"
  refused (DraftChoices.resolve a (yes.push 0)) "invalid-wire"
  -- Exercise the duplicate check separately from the overvote check.
  let [shape] := a.style.ballot.contests | throw (IO.userError "unexpected fixture style")
  let both := {shape with votesAllowed := 2}
  let align := DraftChoices.align (AuthenticatedDraft.current v)
    (Definition.parse_marks v.timeline.view.current.checked.parsed).1 [both]
  let y : Cbor.Token := .of "yes"
  let n : Cbor.Token := .of "no"
  refused (align [(shape.id, [y,y])]) "ballot.option"
  refused (align [(shape.id, [y, .of "absent"])]) "ballot.option"
  refused (align []) "ballot.style"
  refused (align [(shape.id, []), (shape.id, [])]) "ballot.style"
  for selected in [[y,n], [n,y]] do
    unless (← unwrap (align [(shape.id, selected)])).val == [[1,1]] do
      throw (IO.userError "selection order changed the marks")
  let draft ← unwrap (AuthenticatedDraft.prepare a seed [[0,1]])
  let entry ← unwrap (LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (f 21))
  let header ← unwrap (BallotHeader.bind 1 code entry (f 8))
  let sig := header.signature.val
  let candidate ← unwrap (CompleteDraft.finish a draft sig)
  unless draft.val.header.state == 2 && draft.val.header.revision == 2 &&
      candidate.body.parts == [f 28] && candidate.body.header == f 8 &&
      candidate.body.credential == credentialBody && LogEntry.codec.encode candidate.entry == f 21 &&
      DraftBallot.signingInput draft == BallotHeader.signingInput 1 code header &&
      DraftBallot.tracker draft == entry.id do
    throw (IO.userError "replacement draft differs from the signed fixture")
  for bad in [ByteArray.empty, sig.extract 0 (sig.size - 1),
      sig.set! 0 (sig[0]! ^^^ 1), sig.set! 3404 (sig[3404]! ^^^ 1)] do
    refused (CompleteDraft.finish a draft bad) "ballot.signature"
  refused (CompleteDraft.finish a draft (zeros (headerLimit + 1))) "row.oversize"
  -- A different choice or a fresh sealing draw changes the signing bytes.
  let changed ← unwrap (AuthenticatedDraft.prepare a seed [[1,0]])
  refused (CompleteDraft.finish a changed sig) "ballot.signature"
  let otherSeed : Nonce.Seed := ⟨⟨Array.replicate 32 3⟩, by simp [ByteArray.size]⟩
  let resealed ← unwrap (AuthenticatedDraft.prepare a otherSeed [[0,1]])
  refused (CompleteDraft.finish a resealed sig) "ballot.signature"

  -- Once the new ballot is in the checkpoint, its slot is occupied again.
  let after ← unwrap (AdmissionReport.verify .test pin code (input 13 6))
  refused (AuthenticatedDraft.authorize after handle credentialBody) "ballot.replacement"

  -- Each synthetic review below gets a distinct token, even when the
  -- deterministic fixture reproduces the same signing bytes.
  let review : IO DraftSession.Review := do
    let r ← unwrap (← DraftSession.beginReview v handle credentialBody seed [[0,1]])
    unless r.signingInput == DraftBallot.signingInput draft && r.tracker == entry.id do
      throw (IO.userError "session offered different signing bytes or tracker")
    return r
  let exact := fun (completed : DraftSession.Completed) => do
    unless LogEntry.codec.encode completed.entry == f 21 &&
        BallotHeader.codec.encode completed.header == f 8 && completed.body.header == f 8 &&
        completed.body.credential == credentialBody &&
        completed.body.parts == [f 28] do
      throw (IO.userError "completed session changed the signed ballot")
  -- A preparation refusal must reach the caller without producing a review.
  refused (← DraftSession.beginAuthorized a seed []) "ballot.style"
  -- Even failures before history verification consume the review.
  let malformed ← review
  refused (← DraftSession.finishFrom malformed.token pin.val code.val ByteArray.empty sig) "invalid-wire"
  refused (← DraftSession.finish malformed.token v sig) "session.consumed"
  let fromNames ← unwrap (← DraftChoices.beginReview a seed yes)
  unless fromNames.tracker == entry.id && fromNames.signingInput == DraftBallot.signingInput draft do
    throw (IO.userError "named choice changed the reviewed bytes")
  let completed ← unwrap (← DraftSession.finish fromNames.token v sig)
  exact completed
  -- Feed the actual bytes emitted by the private export into public intake.
  let wire := PrivateDraft.submission completed
  let received ← unwrap (SubmissionWire.read wire)
  let checked ← unwrap (Submission.validate v received)
  unless received.decoded.id == entry.id && checked.header.revision == 2 &&
      checked.retained == header.parts.val do
    throw (IO.userError "candidate validation changed the reviewed ballot")
  refused (Submission.validate after received) "ballot.revision"
  refused (SubmissionWire.read (wire.push 0)) "invalid-wire"
  refused (SubmissionWire.read (wire.extract 0 (wire.size - 1))) "invalid-wire"
  let first ← review
  let cancelled ← review
  unwrap (← DraftSession.cancel cancelled.token)
  refused (← DraftSession.cancel cancelled.token) "session.consumed"
  refused (← DraftSession.finish cancelled.token v sig) "session.consumed"
  -- The prefix is identified by its authenticated log, not by the order of
  -- signatures in the envelope. Reverify it with the witness line first.
  let some note := Log.readNote (f 47) | throw (IO.userError "invalid note")
  let some reordered := Log.printNote ⟨note.text, note.lines.reverse⟩
    | throw (IO.userError "invalid reordered note")
  unless reordered != f 47 do throw (IO.userError "unchanged note")
  let x := input 12 47
  let same ← unwrap (AdmissionReport.verify .test pin code
    { x with rules := { x.rules with note := reordered } })
  exact (← unwrap (← DraftSession.finish first.token same sig))
  refused (← DraftSession.finish first.token v sig) "session.consumed"
  refused (← DraftSession.cancel first.token) "session.consumed"

  -- Neither a newer verified history nor a bad signature allows a retry
  -- with the original prefix and the correct signature on the same token.
  let stale ← review
  refused (← DraftSession.finish stale.token after sig) "session.changed"
  refused (← DraftSession.finish stale.token v sig) "session.consumed"
  let rollback ← review
  refused (← DraftSession.finish rollback.token prior sig) "session.changed"
  -- The same position in a different signed election is not this draft's prefix.
  let g ← fixture "tests/fixtures/amended-close.txt"
  let other ← unwrap (AdmissionReport.verify .test (← digest (g 1)) (← digest (g 2))
    (makeInput g 12 47))
  let switched ← review
  refused (← DraftSession.finish switched.token other sig) "session.changed"
  let invalid ← review
  refused (← DraftSession.finish invalid.token v (sig.set! 0 (sig[0]! ^^^ 1))) "ballot.signature"
  refused (← DraftSession.finish invalid.token v sig) "session.consumed"
  refused (← DraftSession.beginReview v handle (f 31) seed [[0,1]]) "row.body-digest"
  refused (← DraftSession.beginReview after handle credentialBody seed [[0,1]]) "ballot.replacement"

  -- Release two dedicated threads together. Either may win, but only one
  -- can return the signed candidate. No sleeps or scheduler assumptions.
  let raced ← review
  let gate ← IO.Promise.new (α := Unit)
  let start := fun (ready : IO.Promise Unit) => BaseIO.asTask (prio := .dedicated) do
    ready.resolve ()
    let _ ← IO.wait gate.result!
    DraftSession.finish raced.token v sig
  let readyA ← IO.Promise.new (α := Unit)
  let readyB ← IO.Promise.new (α := Unit)
  let taskA ← start readyA
  let taskB ← start readyB
  let _ ← IO.wait readyA.result!
  let _ ← IO.wait readyB.result!
  gate.resolve ()
  match ← IO.wait taskA, ← IO.wait taskB with
  | .ok winner, .error "session.consumed"
  | .error "session.consumed", .ok winner => exact winner
  | _, _ => throw (IO.userError "concurrent completion did not have exactly one winner")
  IO.println "Authenticated replacement and one-shot completion matched the signed ballot."
