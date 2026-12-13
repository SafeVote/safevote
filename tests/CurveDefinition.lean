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
  unless Hash.Sha256.Hex.encode pin.val == "80f26db8d5e9fe8cd109e1f3fa830847b4a825ccec914a991ad32c51165e0fca" do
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
  checkProfile curve "7987a07f1a3b358a760a3d7df3dd2ecb8d603eff5ef8854f9b43c6b202d780fa" "measure" "plurality" 1 false
  checkProfile (render candidate people []) "b4b58031306bd892f9d262296c99d853250133477f06c22cf4f53324eb3f07ee" "candidate" "plurality" 1 false
  for (variation, expected) in [("n-of-m", "a230fb8b13131f57ebf288e45f62448e02abc97a12193264a18c78921bcdd82a"),
      ("approval", "fe4caec7f9f717c29e9d8936ede88a487d1204b17d11ccda693a2408e13be065")] do
    checkProfile (render ((candidate.set 4 (.text variation)).set 5 (.uint 2)) people []) expected "candidate" variation 2 false
  checkProfile (render slate people ["registered"]) "833d971cd1bfe92c203751a743b726c72f8da19d211b78787efc32e5269c3c87" "candidate" "plurality" 1 true
  for (variation, measurePin, filedPin) in [
      ("n-of-m", "5810e9c6e8ff5a06a0fda4abb2d192b506d01066b80cf33695b01c99ce0f88c7",
        "be83814b5d0fcb39b4c73acec007e20cd5a8d7a8ac7e7acd092b185a223df6c1"),
      ("approval", "71783fe29a8becddf5421b66d65ed4009b35d3455bbc517471590872d567e847",
        "329aa2f159ee87df7967e4d670dceeeabb97d0996f4d3b120033266f8118d875")] do
    let varied := fun (fields : List Value) => (fields.set 4 (.text variation)).set 5 (.uint 2)
    checkProfile (render (varied measure) [] []) measurePin "measure" variation 2 false
    checkProfile (render (varied slate) people ["registered"]) filedPin "candidate" variation 2 true
  let some (Value.array [yes, _]) := measure[9]? | throw (IO.userError "missing measure options")
  let blank := Value.array [.text "no", .text "blank", .array [], .array [], title "Abstain", .array []]
  checkProfile (render (measure.set 9 (.array [yes, blank])) [] [])
    "51710aef823b2f75827afd7f3b35bbc48d0145423b0ee5ca29a7ef54c323e79a" "measure" "plurality" 1 false true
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
