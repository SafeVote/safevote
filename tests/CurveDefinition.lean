import SafeVote.Format2.Definition

/-! CODEC-03. Canonical binary sum definitions under the draft P-384 reader.
    The source election, authority keys and West's display order come from the
    retained integer fixture. The expected pins were computed independently
    with tests/reference/cbor.ts and Node SHA-256. -/

open SafeVote SafeVote.Cbor SafeVote.Profile SafeVote.Format2

private def refused {α} (label reason : String) (result : Check α) : IO Unit := do
  match result with
  | .error actual => unless actual == reason do
      throw (IO.userError s!"{label}: expected {reason}, got {actual}")
  | .ok _ => throw (IO.userError s!"{label}: expected {reason}, accepted")

private def title (s : String) : Value := .array [.array [.text "en", .text s]]
private def option (id kind candidate : String) : Value :=
  .array [.text id, .text kind, .array [.text candidate], .array [], title id, .array []]
private def person (id : String) : Value := .array [.text id, title id, .array [], .array []]
private def descriptor (slots : UInt64) (mode : String) (bytes : UInt64) : Value :=
  .array [.array [.uint slots, .text mode, .uint bytes]]

private def checkProfile (raw : Bytes) (pin kind variation : String) (limit : Nat)
    (registered : Bool) (explicitBlank := false) : IO Unit := do
  unless Hash.Sha256.Hex.encode (sha raw) == pin do
    throw (IO.userError s!"changed fixture for {kind}/{variation}, registered={registered}")
  let p := ContestProof.digest raw
  let d ← IO.ofExcept (Definition.readCurveDraft p raw)
  let [c] := d.election.contests | throw (IO.userError "expected City contest")
  let [style] := d.election.styles | throw (IO.userError "expected West style")
  let .array (suiteRule :: _) := d.election.rules | throw (IO.userError "missing suite rule")
  unless Cbor.encode suiteRule == Cbor.encode (Definition.rule "suite" [.text "sv2-p384-sha512"]) &&
      Cbor.encode d.value == raw && c.shape.id.val == "city" &&
      c.kind == kind && c.variation == variation && c.shape.votesAllowed == limit &&
      c.shape.bound == 1 && c.shape.columns == 2 && c.shape.textCiphertexts == 0 &&
      !c.shape.ranked && c.writeIns.isNone && c.tally == .sum &&
      c.canonical.map Subtype.val == ["yes", "no"] &&
      (style.display.getD "city" []).map Subtype.val == ["no","yes"] &&
      d.election.policy.registeredWriteIns == registered do
    throw (IO.userError s!"unexpected typed contest for {kind}/{variation}")
  let [yes, no] := c.labels | throw (IO.userError "expected two option labels")
  if kind == "candidate" then
    unless yes.candidate.map Subtype.val == some "kim" && no.candidate.map Subtype.val == some "lee" &&
        no.kind == (if registered then "write-in" else "candidate") do
      throw (IO.userError "wrong candidate binding")
  else unless yes.kind == "choice" && yes.candidate.isNone && no.candidate.isNone &&
      no.kind == (if explicitBlank then "blank" else "choice") && (!explicitBlank || no.title == "Abstain") do
    throw (IO.userError "wrong measure labels")
  refused "ordinary test-election reader" "class.unsupported"
    (Definition.read Definition.profileCaps .test p raw)

def main : IO Unit := do
  let fields ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let some raw := fields[0]? >>= (Log.readBase64 ·.toUTF8) | throw (IO.userError "missing definition")
  let pin := ContestProof.digest raw
  unless Hash.Sha256.Hex.encode pin.val == "f78eefdabf3c61e3977a43567b6d2a1066d76ff361399ac4d88b54409a854466" do
    throw (IO.userError "original definition changed")
  let ordinary ← IO.ofExcept (Definition.read Definition.profileCaps .test pin raw)
  let .array base := ordinary.value | throw (IO.userError "invalid source")
  let some (Value.array [Value.array measure]) := base[8]? | throw (IO.userError "missing City")
  let some (Value.array policy) := base[11]? | throw (IO.userError "missing policy")
  let renderWith := fun (settings contest people : List Value) (modes : List String) =>
    Cbor.encode (.array ((((base.set 1 (.text "sv2-p384-sha512")).set 7 (.array people)).set 8
      (.array [.array contest])).set 11 (.array (settings.set 7 (.array (modes.map Value.text))))))
  let render := renderWith policy
  let people := ["kim", "lee"].map person
  let candidate := (((measure.set 1 (.text "candidate")).set 6 (.uint 1)).set 9
    (.array [option "yes" "candidate" "kim", option "no" "candidate" "lee"]))
  let slate := (candidate.set 9 (.array [option "yes" "candidate" "kim", option "no" "write-in" "lee"])).set 10
    (descriptor 0 "registered" 0)
  let curve := render measure [] []
  checkProfile curve "fd161fc141098d5febd44964b1a9779a378031719695943a2072b06aa3c04929" "measure" "plurality" 1 false
  checkProfile (render candidate people []) "56c90cbbf5a3caf6e6dd5169509a6fc0e8dcbad95c6bf20b93e3c19a7d77e6b1" "candidate" "plurality" 1 false
  for (variation, expected) in [("n-of-m", "35cf4fb4ed6eb972291a8ec86aaa2e3050d08e9e5cda96c1b693518872934a02"),
      ("approval", "f86a2f450d82c55e493588c9613535317b9d3a52d0b581072fe95f6def0db545")] do
    checkProfile (render ((candidate.set 4 (.text variation)).set 5 (.uint 2)) people []) expected "candidate" variation 2 false
  checkProfile (render slate people ["registered"]) "e5a851c01ff1636c9464675ff23ad9ad8e1d648ff0369bfb6ea2615013688664" "candidate" "plurality" 1 true
  for (variation, measurePin, filedPin) in [
      ("n-of-m", "5466f1d217c89084f8088ca48ae75d16129ec07dc59f1704174a2063c751782f",
        "c9dabbd97c2bb7f4c1368cd0a1596597763d0cbd90393523c290cbbc502451cf"),
      ("approval", "5da9cb1003cf13b1ddb75feeafdd23eae7a45bbf79819146c1e237a06218416c",
        "361224d94deecd8fb8b9f499a7cd5fbf31b74768e0dade09386acd5ba39704a0")] do
    let varied := fun (fields : List Value) => (fields.set 4 (.text variation)).set 5 (.uint 2)
    checkProfile (render (varied measure) [] []) measurePin "measure" variation 2 false
    checkProfile (render (varied slate) people ["registered"]) filedPin "candidate" variation 2 true
  let some (Value.array [yes, _]) := measure[9]? | throw (IO.userError "missing measure options")
  let blank := Value.array [.text "no", .text "blank", .array [], .array [], title "Abstain", .array []]
  checkProfile (render (measure.set 9 (.array [yes, blank])) [] [])
    "529764d29263e96923de43cdb2b13fca5a772e3226a0e801d25d350168e61462" "measure" "plurality" 1 false true
  let read := fun (b : Bytes) => Definition.readCurveDraft (ContestProof.digest b) b
  refused "old integer pin" "row.body-digest" (Definition.readCurveDraft pin curve)
  refused "trailing byte under matching pin" "encoding.trailing" (read (curve.push 0))
  refused "integer suite" "class.unsupported" (read raw)
  refused "unregistered suite" "suite.unknown" (read (Cbor.encode (.array (base.set 1 (.text "sv2-p521-sha512")))))
  for cipher in ["commit", "dl-lattice", "unknown-cipher"] do
    refused s!"cipher {cipher}" "definition.registry" (read (render (measure.set 11 (.text cipher)) [] []))
  let openPath := ((measure.set 12 (.text "open")).set 13 (.array [.text "district-mix"])).set 14 (.array [.text "tw-rows"])
  refused "open tw-rows" "class.unsupported" (read (render openPath [] []))
  for shuffle in ["hash-only", "unknown-shuffle"] do
    refused s!"shuffle {shuffle}" "definition.registry" (read (render (openPath.set 14 (.array [.text shuffle])) [] []))
  refused "ranked open" "class.unsupported"
    (read (render ((openPath.set 4 (.text "rcv")).set 7 (.uint 2)) [] []))
  refused "rank field on sum" "class.unsupported" (read (render (measure.set 7 (.uint 2)) [] []))
  refused "ranked variation on sum" "class.unsupported" (read (render (measure.set 4 (.text "rcv")) [] []))
  refused "weighted marks" "class.unsupported" (read (render (measure.set 8 (.uint 2)) [] []))
  -- Both text descriptors have a mixing group, signed write-in permission, and
  -- room for the named slot and byte. Rule 9 has no curve text embedding.
  let withText := policy.set 11 (.array [.uint 1,.uint 2,.uint 4,.uint 1,.uint 1])
  let counterPath := openPath.set 12 (.text "sum")
  for (mode, path) in [("counter", counterPath), ("open", openPath)] do
    refused s!"voter text {mode}" "definition.registry"
      (read (renderWith withText (path.set 10 (descriptor 1 mode 1)) [] [mode]))
  refused "filed candidate missing from roster" "definition.invalid"
    (read (render slate [person "kim"] ["registered"]))
  refused "filed mode missing from policy" "definition.invalid" (read (render slate people []))
  for kind in ["retention", "party"] do
    refused s!"contest kind {kind}" "definition.invalid" (read (render (measure.set 1 (.text kind)) [] []))
  for kind in ["party", "list", "list-candidate"] do
    let reserved := Value.array [.text "no", .text kind, .array [], .array [], title "No", .array []]
    refused s!"option kind {kind}" "class.unsupported" (read (render (measure.set 9 (.array [yes, reserved])) [] []))
  refused "Borda with two ranks" "class.unsupported"
    (read (render ((openPath.set 4 (.text "borda")).set 7 (.uint 2)) [] []))
  for variation in ["cumulative", "range", "majority", "super-majority", "proportional", "other"] do
    let bound : UInt64 := if variation == "cumulative" || variation == "range" then 2 else 1
    refused s!"variation {variation}" "class.unsupported"
      (read (render ((measure.set 4 (.text variation)).set 8 (.uint bound)) [] []))
  refused "another counting function" "class.unsupported"
    (read (render (measure.set 15 (.array [.text "allocation", .array []])) [] []))
  refused "plurality parameter" "class.unsupported"
    (read (render (measure.set 15 (.array [.text "plurality", .array [.array [.text "tie", .text "example"]]])) [] []))
  refused "cross-contest control" "class.unsupported"
    (read (render (measure.set 16 (.array [.array [.array [.text "city"], .text "recall"]])) [] []))
  refused "registered descriptor on a measure" "definition.invalid"
    (read (render (measure.set 10 (descriptor 0 "registered" 0)) [] ["registered"]))
  for (slots, size) in [(1,0), (0,1)] do
    refused s!"registered dimensions {slots}/{size}" "definition.invalid"
      (read (render (slate.set 10 (descriptor slots "registered" size)) people ["registered"]))
  IO.println "Verified ten pinned P-384 definitions, ordinary admission refusals and curve declaration controls."
