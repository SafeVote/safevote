import SafeVote.Format2.DefinitionTimeline

open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Cbor

-- Synthetic public points [1]G ... [17]G. ML-DSA and SLH-DSA fields are
-- distinct placeholders, suitable for parsing tests only.
private def points := Sig.Ecdsa.P384.multiplesAffine 18
private def sigKey (index : Nat) (record := false) : Value :=
  let ec := match points[index]? with
    | some (.affine x y) => (⟨#[4]⟩ : Bytes) ++ fixed 48 x ++ fixed 48 y
    | _ => ByteArray.empty
  let pub := fixed 1952 index ++ ec ++ if record then fixed 48 index else .empty
  .array [.text (if record then "mldsa65-p384-slh192s" else "mldsa65-p384"), .bytes pub]

private def authorityValue : Value :=
  .array [
    .array [sigKey 1, sigKey 2 true],
    .array [sigKey 3, sigKey 4 true],
    .array [.text "log.example/election", sigKey 5],
    .array [.array [
      .array [.text "east.example", sigKey 6, sigKey 7 true],
      .array [.text "west.example", sigKey 8, sigKey 9 true]], .uint 2],
    .array [.array [.array [sigKey 10, sigKey 11 true]], .uint 1],
    .array [.uint 2, .array [
      .array [.uint 1, sigKey 12, sigKey 13 true, .text "one"],
      .array [.uint 2, sigKey 14, sigKey 15 true, .text "two"],
      .array [.uint 3, sigKey 16, sigKey 17 true, .text "three"]]]]

open SafeVote.Format2.Authorities

private def refusal (raw : Bytes) (wanted : String) : IO Unit := do
  match Authorities.read raw with
  | .ok _ => throw (IO.userError s!"expected {wanted}, accepted block")
  | .error reason =>
    unless reason == wanted do throw (IO.userError s!"expected {wanted}, got {reason}")

private def reject (b : Block) (wanted := "definition.invalid") :=
  refusal (codec.encode b) wanted

private def accept (b : Block) : IO Unit := do
  let .ok found := Authorities.read (codec.encode b) | throw (IO.userError "valid block refused")
  unless found.trust.ok && codec.encode found == codec.encode b do
    throw (IO.userError "unexpected trust or block encoding")

namespace DefinitionTests

private def caps : Definition.Caps := ⟨4, 8, 12, 500, 0, 64, false⟩
private def title (s : String) : Value := .array [.array [.text "en", .text s]]
private def choice (id : String) : Value :=
  .array [.text id, .text "choice", .array [], .array [], title id, .array []]
private def race (id : String) (votes := (1 : UInt64)) : Value :=
  .array [.text id, .text "measure", title id, .text "ward", .text "n-of-m",
    .uint votes, .uint 0, .uint 0, .uint 1, .array [choice "yes", choice "no"],
    .array [], .text "dl", .text "sum", .array [], .array [],
    .array [.text "plurality", .array []], .array [], .array []]

private def settings : List Value :=
  [.text "reissue", .array [], .text "auto", .array [], .array [.text "draft-check"],
   .array [.uint 0, .uint 0], .uint 1, .array [], .array [.text "voter-hybrid"],
   .uint 5, .array [.uint 30, .uint 40],
   .array [.uint 4, .uint 8, .uint 12, .uint 500, .uint 0], .array []]

private def style (district := "ward") (first := "no") (second := "yes") : Value :=
  .array [.text "standard", .array [.text district], .array [], .array [.text "en"],
    .array [.array [.text "b", .array [.text "yes", .text "no"]],
      .array [.text "a", .array [.text first, .text second]]], .array []]

private def fields : List Value :=
  [.text "sv2", .text "sv2-int4096-sha256", .text "test", .array [.uint 1, .array []],
   .array [.text "city", title "Election", .text "local", .text "2026-01-01",
     .uint 10, .uint 20, .array []],
   .array [.array [.text "ward", .text "district", title "Ward", .array [], .array []]],
   .array [], .array [], .array [race "a", race "b" 3], .array [style], authorityValue,
   .array settings, .array []]

private def failWith {α} (result : Check α) (wanted : String) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"accepted, expected {wanted}")
  | .error code => unless code == wanted do throw (IO.userError s!"got {code}, expected {wanted}")

private def changed (atIndex : Nat) (v : Value) (code := "definition.invalid") : IO Unit :=
  failWith (Definition.parse caps .test (.array (fields.set atIndex v))) code

/-- The preview capability chooses which signed rules can be read. The
    pinned bytes choose the tally path, group, shuffle and column order. -/
private def openBinaryTests : IO Unit := do
  let definition (tally : String) (group shuffle : Value) := match race "a" with
    | .array xs => Cbor.encode (.array (fields.set 8 (.array [
        .array (((xs.set 12 (.text tally)).set 13 group).set 14 shuffle), race "b" 3])))
    | _ => ByteArray.empty
  let group := Value.array [.text "city-mix"]
  let shuffle := Value.array [.text "tw-rows"]
  let preview := Definition.openPreviewCaps
  let raw := definition "open" group shuffle
  let pin := ContestProof.digest raw
  failWith (Definition.read Definition.profileCaps .test pin raw) "class.unsupported"
  let .ok d := Definition.read preview .test pin raw | throw (IO.userError "mixed definition refused")
  let [a,b] := d.election.contests | throw (IO.userError "lost a declared contest")
  unless a.mixGroup?.map Subtype.val == some "city-mix" && b.mixGroup?.isNone &&
      !Definition.sumOnly d.election.contests && a.canonical.map Subtype.val == ["yes","no"] &&
      d.election.policy.minimumGroupSize == 5 &&
      Cbor.encode a.summary == Cbor.encode (Definition.rule "contest" [.text "a",.text "n-of-m",.uint 1,.uint 0,
        .uint 0,.uint 1,.text "dl",.text "open",group,shuffle,.array [],
        .array [.text "plurality",.array []],.array []]) do
    throw (IO.userError "mixed profile changed the pinned contest rules")
  failWith (Definition.requireSumOnly d.election.contests) "class.unsupported"
  let sum := definition "sum" (.array []) (.array [])
  let .ok plain := Definition.read preview .test (ContestProof.digest sum) sum
    | throw (IO.userError "sum definition refused in preview")
  unless Definition.sumOnly plain.election.contests do throw (IO.userError "lost sum routing")
  failWith (Definition.read preview .test pin sum) "row.body-digest"
  for bad in [definition "sum" group shuffle, definition "open" (.array []) shuffle,
      definition "open" group (.array []),
      definition "open" (.text "city-mix") shuffle, definition "other" group shuffle] do
    failWith (Definition.read preview .test (ContestProof.digest bad) bad) "class.unsupported"
  -- The shuffle registry applies even when this profile cannot count open contests.
  for algorithm in ["hash-only", "unknown-shuffle"] do
    let bad := definition "open" group (.array [.text algorithm])
    for caps in [Definition.profileCaps, preview] do
      failWith (Definition.read caps .test (ContestProof.digest bad) bad) "definition.registry"
  let invalid := definition "open" (.array [.text ""]) shuffle
  if (Definition.read preview .test (ContestProof.digest invalid) invalid).isOk then
    throw (IO.userError "accepted an empty group token")

/-- Signed text limits, tally path and the option permutation describe different
    parts of the same contest. The display lists named options only. -/
private def openWriteInTests : IO Unit := do
  let .array raceA := race "a" | throw (IO.userError "invalid fixture contest")
  let descriptor (slots bytes : UInt64) := Value.array [.array [.uint slots,.text "open",.uint bytes]]
  let modes := Value.array [.text "open"]
  let packet (text policy : Value) (path := "open") (display := style) :=
    let mixing := path == "open"
    let a := (((raceA.set 10 text).set 12 (.text path)).set 13
      (.array (if mixing then [.text "city-mix"] else []))).set 14
      (.array (if mixing then [.text "tw-rows"] else []))
    let limits := Value.array [.uint 4, .uint 8, .uint 12, .uint 500, .uint 3]
    Cbor.encode (.array (((fields.set 8 (.array [.array a,race "b" 3])).set 9
      (.array [display])).set 11 (.array ((settings.set 7 policy).set 11 limits))))
  let read (raw : Bytes) (caps := Definition.openPreviewCaps) :=
    Definition.read caps .test (ContestProof.digest raw) raw
  let raw := packet (descriptor 2 3) modes
  let .ok d := read raw | throw (IO.userError "valid open write-in definition refused")
  let a :: _ := d.election.contests | throw (IO.userError "lost open contest")
  let some layout := a.writeIns | throw (IO.userError "lost write-in layout")
  let [s] := d.election.styles | throw (IO.userError "lost ballot style")
  unless layout.options == 2 && layout.slots == 2 && layout.maxBytes == 3 && layout.width == 2 &&
      a.shape.columns == 4 && a.shape.textCiphertexts == 4 &&
      a.canonical.map Subtype.val == ["yes","no"] &&
      (s.display.getD "a" []).map Subtype.val == ["no","yes"] do
    throw (IO.userError "write-in slots changed the named option permutation or ciphertext layout")
  failWith (read raw Definition.profileCaps) "class.unsupported"
  failWith (read (packet (descriptor 2 3) modes "sum")) "definition.invalid"
  failWith (read (packet (descriptor 2 3) (.array []))) "definition.invalid"
  failWith (read (packet (descriptor 0 3) modes)) "definition.invalid"
  failWith (read (packet (descriptor 2 0) modes)) "definition.invalid"
  failWith (read (packet (descriptor 2 4) modes)) "definition.invalid"
  failWith (read (packet (.array [.array [.uint 2,.text "open"]]) modes)) "class.unsupported"
  let withSlot := Value.array [.text "standard",.array [.text "ward"],.array [],.array [.text "en"],
    .array [.array [.text "b",.array [.text "yes",.text "no"]],
      .array [.text "a",.array [.text "no",.text "yes",.text "write-in"]]],.array []]
  failWith (read (packet (descriptor 2 3) modes "open" withSlot)) "definition.invalid"

private def historyTests : IO Unit := do
  let link := fun (n : UInt64) (previous : Bytes) =>
    Value.array [.uint n, .array [.bytes (sha previous)]]
  let body := fun (v : Value) => Cbor.encode (.array (fields.set 3 v))
  let read := fun (raw : Bytes) => Definition.read caps .test (ContestProof.digest raw) raw
  -- Draft one decodes, but its election is invalid. It must never be
  -- treated as the checked election or used to supply its rules.
  let first := Cbor.encode (.array (fields.set 8 (.array [])))
  failWith (read first) "definition.invalid"
  let second := body (link 2 first)
  let third := body (link 3 second)
  let .ok d := read third | throw (IO.userError "refused version three")
  let .ok absent := DefinitionHistory.verify d [] | throw (IO.userError "required earlier drafts")
  let .ok partialHistory := DefinitionHistory.verify d [second] | throw (IO.userError "partial history")
  let .ok full := DefinitionHistory.verify d [second, first] | throw (IO.userError "full history")
  unless absent.number == 3 && absent.oldest == 3 && absent.next.map Subtype.val == some (sha second) &&
      partialHistory.oldest == 2 && partialHistory.next.map Subtype.val == some (sha first) &&
      full.oldest == 1 && full.next.isNone do
    throw (IO.userError "incorrect history boundary")
  failWith (DefinitionHistory.verify d [first, second]) "row.body-digest"
  failWith (DefinitionHistory.verify d [second, first.push 0]) "row.body-digest"
  failWith (DefinitionHistory.verify d [second, first, first]) "definition.history"
  failWith (DefinitionHistory.verify d (List.replicate 65 first)) "limits.exceeded"
  let half := zeros (Authorities.maxBytes / 2 + 1)
  failWith (DefinitionHistory.verify d [half, half]) "limits.exceeded"
  failWith (DefinitionHistory.verify d [zeros (Authorities.maxBytes + 1)]) "row.oversize"
  let prior := fun (n : UInt64) (earlier : Bytes) (wanted : String) => do
    let .ok later := read (body (link n earlier)) | throw (IO.userError "refused successor")
    failWith (DefinitionHistory.verify later [earlier]) wanted
  prior 3 first "definition.history"
  prior 2 (first.push 0) "encoding.trailing"
  prior 3 (body (.array [.uint 2, .array []])) "definition.history"
  prior 2 (body (link 1 first)) "definition.history"
  prior 2 (body (link 0 first)) "definition.history"
  prior 3 (body (.array [.uint 2, .array [.bytes (zeros 31)]])) "encoding.shape"
  let max : UInt64 := 18446744073709551615
  let penultimate := body (link (max - 1) first)
  let .ok high := read (body (link max penultimate)) | throw (IO.userError "maximum definition version")
  let .ok step := DefinitionHistory.verify high [penultimate] | throw (IO.userError "high predecessor")
  unless step.oldest == max - 1 do throw (IO.userError "version wrapped")
  for invalid in [Value.array [.uint 0, .array []], link 0 first, link 1 first] do
    changed 3 invalid
  for bad in [Value.uint 1, .array [.uint 2, .bytes (zeros 32)], .array [.uint 2, .array [.uint 7]],
      .array [.uint 2, .array [.bytes (zeros 31)]], .array [.uint 2, .array [.bytes (zeros 33)]],
      .array [.uint 2, .array [.bytes (zeros 32), .bytes (zeros 32)]]] do
    changed 3 bad "encoding.shape"

-- Body-only records are not skippable extensions. No signature or checkpoint
-- is needed to test this post-lock scanner under a synthetic definition.
private def rowTests (pin : Digest) (raw : Bytes) : IO Unit := do
  let .ok start := DefinitionTimeline.epoch .test pin raw
    | throw (IO.userError "invalid initial epoch")
  let row := fun (name : Token) (critical : Bool) (version : UInt64) =>
    LogEntry.codec.encode ⟨name, version, critical, pin, pin, []⟩
  let scan := fun entries => DefinitionTimeline.scan start.val pin 7 entries []
  let scanRoll := fun entries => DefinitionTimeline.scan start.val pin 7 entries [] true
  let roll := row (.of "roll-amend") true 1
  failWith (scan [roll]) "class.unsupported"
  failWith (scanRoll [row (.of "roll-amend") false 1]) "encoding.shape"
  failWith (scanRoll [row (.of "roll-amend") true 2]) "row.unknown-critical"
  failWith (scanRoll [row (.of "decision") true 1]) "class.unsupported"
  failWith (scanRoll [row (.of "close-row") true 1]) "close.order"
  let header := LogEntry.codec.encode ⟨.of "ballot-header", 1, true, pin, pin,
    [.bytes pin.val, .bytes pin.val, .uint 0, .uint 1]⟩
  let .ok view := scanRoll [roll, header] | throw (IO.userError "roll changed definition state")
  unless view.ids.isEmpty && view.successors.isEmpty && view.headers.map Prod.fst == [8] do
    throw (IO.userError "roll changed definition sequence or ballot position")
  -- Only the whole-roll canvass profile can defer these rows to the schedule.
  let scanCanvass := fun entries => DefinitionTimeline.scan start.val pin 7 entries [] true true
  let close := row (.of "close-row") true 1
  let decision := row (.of "decision") true 1
  failWith (DefinitionTimeline.scan start.val pin 7 [] [] false true) "class.unsupported"
  failWith (scan [close]) "close.order"
  failWith (scan [decision]) "class.unsupported"
  failWith (scanCanvass [row (.of "count-row") true 1]) "close.order"
  failWith (scanCanvass [row (.of "unknown") true 1]) "row.unknown-critical"
  let .ok through := scanCanvass [decision, roll, header, close, decision, close]
    | throw (IO.userError "whole-roll canvass rows refused")
  unless through.ids.isEmpty && through.successors.isEmpty && through.headers.map Prod.fst == [9] do
    throw (IO.userError "canvass rows changed definition sequence or ballot position")
  let extension := row (.of "future-extension") false 2
  let .ok _ := scan [extension, row (.of "readiness") false 1, row (.of "check-report") false 1]
    | throw (IO.userError "skippable entry refused")
  let .ok [] := RollPrefix.project [⟨extension, none⟩]
    | throw (IO.userError "prefix refused an unknown noncritical extension")
  failWith (scan [row (.of "future-extension") true 2]) "row.unknown-critical"
  failWith (scan [extension, .empty]) "encoding.truncated"
  for name in ([.of "definition", .of "policy-preset", .of "roll-head", .of "roll-leaf",
      .of "credential", .of "ballot-part", .of "mix-chunk", .of "open-chunk",
      .of "received", .of "refusal"] : List Token) do
    failWith (RollPrefix.project [⟨row name false 1, none⟩]) "encoding.shape"
    failWith (scan [extension, row name false 1]) "encoding.shape"
    failWith (scan [row name true 2]) "encoding.shape"

-- 256 contests with 8 binary options and a limit of 7 attain the bound.
private def fullStyle : IO Unit := do
  let ids := (List.range 256).map fun i => "c" ++ toString i
  let options := (List.range 8).map fun i => "o" ++ toString i
  let contests := ids.map fun id => match race id 7 with
    | .array xs => Value.array (xs.set 9 (.array (options.map choice)))
    | other => other
  let content := ids.map fun id => Value.array [.text id, .array (options.map Value.text)]
  let display := Value.array [.text "all", .array [.text "ward"], .array [], .array [.text "en"],
    .array content, .array []]
  let policy := settings.set 11 (.array [.uint 256, .uint 8, .uint 2048, .uint 500, .uint 0])
  let raw := Cbor.encode (.array (((fields.set 8 (.array contests)).set 9 (.array [display])).set
    11 (.array policy)))
  let read := fun limit => Definition.read limit .test (ContestProof.digest raw) raw
  let .ok _ := read Definition.profileCaps | throw (IO.userError "full binary style refused")
  failWith (read {Definition.profileCaps with derivations := 16639}) "limits.exceeded"

def run : IO Unit := do
  fullStyle
  openBinaryTests
  openWriteInTests
  historyTests
  let raw := Cbor.encode (.array fields)
  let pin := ContestProof.digest raw
  rowTests pin raw
  let .ok d := Definition.read caps .test pin raw | throw (IO.userError "refused definition")
  let [s] := d.election.styles | throw (IO.userError "bad style count")
  let [a, b] := s.ballot.contests | throw (IO.userError "bad contest count")
  let .array rules := d.election.rules | throw (IO.userError "bad rules")
  unless a.id.val == "a" && b.id.val == "b" && a.columns == 2 && b.votesAllowed == 3 &&
      ContestRandomness.needsLimit a && !ContestRandomness.needsLimit b &&
      s.units.contains "ward" && !s.units.contains "elsewhere" &&
      (s.display.getD "a" []).map Subtype.val == ["no","yes"] &&
      (d.election.contests.flatMap fun c => c.canonical.map Subtype.val) ==
        ["yes","no","yes","no"] && d.election.policy.replacement == .reissue &&
      d.election.policy.allowed.map Subtype.val == ["voter-hybrid"] &&
      d.election.authorities.trust.threshold == 2 do throw (IO.userError "wrong projection")
  let names := rules.map fun v => match v with | .array (.text n :: _) => n | _ => ""
  unless names == ["suite","mode","voting","guardians","witnesses","canvass","credential-types",
      "replacement","precedence","acceptance","cure-deadline","cast-as-intended","check",
      "mismatch-threshold","write-in-modes","minimum-group-size","retention","limits","preset",
      "contest","contest"] do throw (IO.userError "rule order")
  unless Cbor.encode (.array (rules.drop 3 |>.take 3)) == Cbor.encode (.array [
      .array [.text "guardians", .uint 2, .uint 3], .array [.text "witnesses", .uint 2, .uint 2],
      .array [.text "canvass", .uint 1, .uint 1]]) do throw (IO.userError "wrong thresholds")
  let pointG := point g
  let .ok keys := ElectionContext.Keys.read 3 pointG [pointG,pointG,pointG]
    | throw (IO.userError "invalid fixture key")
  let i : Definition.Inputs := ⟨pin, pin, keys, List.replicate 12 .empty, pin⟩
  let config := d.config i s
  unless config.separated && config.trust.ok && config.policy.authorities.length == 17 &&
      config.history.definitionDigest == pin && config.replacement == .reissue &&
      config.units.map Subtype.val == ["ward"] do throw (IO.userError "bad lock configuration")
  let e : SignedBallot.Evidence := ⟨.empty, ⟨.of "ballot-header", 1, true, pin, pin, []⟩,
    .empty, []⟩
  let leaf : Roll.Leaf := ⟨pin, pin, .of "standard", .of "elsewhere", .of "voter", pin⟩
  let path : Roll.Path := ⟨.empty, Roll.Leaf.codec.encode leaf, 0, []⟩
  failWith (d.verify i [] .empty .empty .proposed [] path ⟨12,64⟩ e) "ballot.style"
  failWith (d.verify {i with ceremony := []} [] .empty .empty .proposed [] path ⟨12,64⟩ e)
    "ceremony.incomplete"
  failWith (Definition.read caps .live pin raw) "definition.invalid"
  failWith (Definition.read caps .test pin (raw.push 0)) "row.body-digest"
  failWith (Definition.read caps .test (ContestProof.digest (raw.push 0)) (raw.push 0))
    "encoding.trailing"
  for small in [{caps with contests := 3}, {caps with options := 7}, {caps with columns := 11},
      {caps with roll := 499}, {caps with derivations := 16}, {caps with derivations := 28}] do
    failWith (Definition.parse small .test (.array fields)) "limits.exceeded"
  let .ok _ := Definition.parse {caps with derivations := 29} .test (.array fields)
    | throw (IO.userError "exact derivation budget refused")
  let .array block := authorityValue | throw (IO.userError "fixture shape")
  changed 10 (.array (block.set 3 (.array [.array (List.replicate 100 (.array [])), .uint 1])))
    "limits.exceeded"
  changed 10 (.array (block.set 5 (.array [.uint 2, .array (List.replicate 65 (.array []))])))
    "limits.exceeded"
  let .array fieldsA := race "a" | throw (IO.userError "fixture contest")
  let big := fieldsA.set 9 (.array (List.replicate 15000 (choice "yes")))
  failWith (Definition.contest ⟨1,15000,15000,1,0,100000,false⟩ ((∅ : Definition.Ids).insert "ward") ∅ (.array big))
    "limits.exceeded"
  changed 1 (.text "unknown") "suite.unknown"
  changed 1 (.text "sv2-p384-sha512") "class.unsupported"
  changed 3 (.array [.uint 2, .array []]) "definition.invalid"
  changed 8 (.array [race "a", race "a"])
  changed 8 (.array [race "a" 0, race "b"])
  changed 9 (.array [style "unknown"])
  changed 9 (.array [style "ward" "yes" "yes"])
  changed 9 (.array [style "ward" "yes" "maybe"])
  changed 9 (.array [style, style])
  changed 10 (.array []) "encoding.shape"
  changed 11 (.array (settings.set 0 (.text "unknown")))
  changed 11 (.array (settings.set 8 (.array [.text "unknown"]))) "definition.registry"
  changed 11 (.array (settings.set 10 (.array [.uint 19, .uint 50])))
  changed 11 (.array (settings.set 11 (.array [.uint 4, .uint 8, .uint 3, .uint 500, .uint 0])))
    "limits.exceeded"
  changed 11 (.array (settings.set 12 (.array [.bytes pin.val]))) "class.unsupported"
  IO.println "Pinned definition, rule order, style rotation, limits and refusals passed"

end DefinitionTests

def main : IO Unit := do
  DefinitionTests.run
  let raw := Cbor.encode authorityValue
  let .ok b := Authorities.read raw | throw (IO.userError "authority fixture refused")
  let .ok parsed := Authorities.parse authorityValue | throw (IO.userError "embedded block refused")
  let [east, west] := b.witnesses | throw (IO.userError "witness layout")
  let [canvasser] := b.canvass | throw (IO.userError "canvass layout")
  let [g1, g2, g3] := b.guardians | throw (IO.userError "guardian layout")
  unless codec.encode b == raw && codec.encode parsed == raw && b.trust.ok &&
      b.trust.origin == "log.example/election".toUTF8 && b.trust.intake == b.intake.key.pub &&
      b.trust.threshold == 2 && b.trust.witnesses ==
        [("east.example".toUTF8, east.key.pub), ("west.example".toUTF8, west.key.pub)] &&
      b.recordKeys.issuer == b.issuer.recordKey.pub && b.recordKeys.reviewer == b.reviewer.recordKey.pub &&
      b.rowKeys.issuer == b.issuer.key.pub && b.rowKeys.reviewer == b.reviewer.key.pub &&
      b.threshold == 2 && b.canvassThreshold == 1 &&
      b.guardians.map (·.index) == [1, 2, 3] && b.authorities ==
        [b.issuer.key.pub, b.issuer.recordKey.pub, b.reviewer.key.pub, b.reviewer.recordKey.pub,
         b.intake.key.pub, east.key.pub, east.recordKey.pub, west.key.pub, west.recordKey.pub,
         canvasser.key.pub, canvasser.recordKey.pub, g1.key.pub, g1.recordKey.pub,
         g2.key.pub, g2.recordKey.pub, g3.key.pub, g3.recordKey.pub] do
    throw (IO.userError "authority projections")

  -- Keep quorum order and count the same affiliation even when nonadjacent.
  let same := {g3 with affiliation := g1.affiliation}
  accept {b with threshold := 3, guardians := [g1, g2, same]}
  reject {b with guardians := [g1, g2, same]}
  reject {b with guardians := [g1, g3, g2]}
  reject {b with guardians := [{g1 with index := 0}, g2, g3]}
  reject {b with guardians := [g1, {g2 with index := 1}, g3]}
  for k in [0, 1, 4, 0xffffffffffffffff] do reject {b with threshold := k}
  for k in [0, 3] do reject {b with witnessThreshold := k}
  for k in [0, 2] do reject {b with canvassThreshold := k}
  for bad in [{b with witnesses := []}, {b with canvass := []}, {b with guardians := []}] do
    reject bad "encoding.shape"

  for name in ["", "a+b", "a b", "a\nb", "a\u007fb", "a\u0080b", "a\u00a0b",
      "a\u2003b", String.ofList (List.replicate 128 'é')] do
    reject {b with intake := {b.intake with origin := name}}
    reject {b with witnesses := [{east with name}, west]}
  accept {b with intake := {b.intake with origin := String.ofList (List.replicate 255 'x')}}
  reject {b with intake := {b.intake with origin := west.name}}
  reject {b with witnesses := [east, {west with name := east.name}]}

  -- Reuse complete keys and each individual component across distant roles.
  reject {b with guardians := [g1, g2, {g3 with key := b.intake.key}]}
  reject {b with canvass := [b.issuer]}
  let row := g3.key.pub
  let recKey := g3.recordKey.pub
  let other := b.reviewer.recordKey.pub
  for key in [Credential.mlKey other ++ Credential.ecKey row,
      Credential.mlKey row ++ Credential.ecKey other] do
    reject {b with guardians := [g1, g2, {g3 with key := {g3.key with pub := key}}]}
  let slh := recKey.extract 0 2049 ++ ElectionLock.slhKey east.recordKey.pub
  reject {b with guardians := [g1, g2, {g3 with recordKey := {g3.recordKey with pub := slh}}]}
  reject {b with issuer := {b.issuer with key := b.issuer.recordKey}} "definition.registry"
  reject {b with canvass := [{canvasser with recordKey := canvasser.key}]} "definition.registry"
  reject {b with intake := {b.intake with key := {b.intake.key with sigtype := .of "unknown"}}}
    "definition.registry"
  for pub in [recKey.push 0, recKey.extract 0 2096, recKey.set! 1952 3,
      recKey.extract 0 1953 ++ zeros 96 ++ ElectionLock.slhKey recKey] do
    reject {b with witnesses := [east, {west with recordKey := {west.recordKey with pub}}]}
      "definition.registry"

  refusal (raw.push 0) "encoding.trailing"
  refusal (⟨#[0x98, 6]⟩ ++ raw.extract 1 raw.size) "encoding.not-shortest"
  refusal (Cbor.encode (.array [])) "encoding.shape"
  refusal ⟨#[0x9a, 0x00, 0x10, 0x00, 0x00]⟩ "limits.exceeded"
  refusal (zeros (Authorities.maxBytes + 1)) "row.oversize"
  IO.println "Draft authority registry, roles, thresholds and key separation passed"
