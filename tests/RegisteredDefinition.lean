import SafeVote.Format2.Definition

/-! Pinned definition cases for the filed-candidate write-in mode (§4.5 and §6.7). -/
open SafeVote SafeVote.Profile SafeVote.Format2 SafeVote.Cbor

private def title (s : String) : Value := .array [.array [.text "en", .text s]]

private def descriptor (mode : String) (slots bytes : UInt64 := 0) : Value :=
  .array [.array [.uint slots, .text mode, .uint bytes]]

private structure Case where
  modes : List String := ["registered"]
  declaration : Value := descriptor "registered"
  contestKind : String := "candidate"
  openPath : Bool := false
  optionKind : String := "write-in"
  refs : List String := ["lee"]

private def option (id kind : String) (refs : List String) : Value :=
  .array [.text id, .text kind, .array (refs.map Value.text), .array [], title id, .array []]

/-- Keep the authority block, deadlines and base registry of the retained election.
    Its style displays the columns in reverse canonical order. -/
private def fixture : IO (Case → Bytes) := do
  let lines ← IO.FS.lines "tests/fixtures/definition-amend.txt"
  let some line := lines[0]? | throw (IO.userError "missing test definition")
  let some raw := Log.readBase64 line.toUTF8 | throw (IO.userError "bad definition base64")
  let .ok (.array fields) := Cbor.decode ⟨16, Authorities.maxBytes⟩ raw
    | throw (IO.userError "bad definition body")
  let some (Value.array policy) := fields[11]? | throw (IO.userError "missing definition policy")
  return fun c =>
    let regular := if c.contestKind == "candidate" then option "yes" "candidate" ["kim"]
      else option "yes" "choice" []
    let contest := Value.array [.text "city", .text c.contestKind, title "Mayor", .text "ward",
      .text "plurality", .uint 1, .uint (if c.contestKind == "candidate" then 1 else 0),
      .uint 0, .uint 1, .array [regular, option "no" c.optionKind c.refs], c.declaration,
      .text "dl", .text (if c.openPath then "open" else "sum"),
      (if c.openPath then .array [.text "mix"] else .array []),
      (if c.openPath then .array [.text "tw-rows"] else .array []), .array [.text "plurality", .array []],
      .array [], .array []]
    let people := ["kim","lee"].map fun id => Value.array [.text id, title id, .array [], .array []]
    let policy := if c.openPath then policy.set 11 (.array [.uint 1,.uint 2,.uint 4,.uint 1,.uint 1])
      else policy
    Cbor.encode (.array (((fields.set 7 (.array people)).set 8 (.array [contest])).set 11
      (.array (policy.set 7 (.array (c.modes.map Value.text))))))

private def check (raw : Bytes) (caps : Definition.Caps) :=
  Definition.read caps .test (ContestProof.digest raw) raw

private def refuse {α} (label expected : String) (result : Check α) : IO Unit := do
  match result with
  | .ok _ => throw (IO.userError s!"{label}: expected {expected}, got success")
  | .error code => unless code == expected do
      throw (IO.userError s!"{label}: expected {expected}, got {code}")

def main : IO Unit := do
  let raw ← fixture
  let registered : Case := {}
  let caps := Definition.profileCaps
  let preview := Definition.openPreviewCaps
  for (limit, modes) in [(caps, ["registered"]), (preview, ["registered","open"]),
      (preview, ["open","registered"])] do
    let d ← IO.ofExcept (check (raw { registered with modes }) limit)
    let [c] := d.election.contests | throw (IO.userError "expected one contest")
    let [regular,filed] := c.labels | throw (IO.userError "expected two options")
    let [style] := d.election.styles | throw (IO.userError "expected one ballot style")
    let modeRule := Cbor.encode (Definition.rule "write-in-modes" [.array (modes.map Value.text)])
    unless (regular.kind, regular.candidate.map Subtype.val) == ("candidate", some "kim") &&
        (filed.kind, filed.candidate.map Subtype.val) == ("write-in", some "lee") &&
        c.canonical.map Subtype.val == ["yes","no"] && c.tally == .sum &&
        c.shape.columns == 2 && c.shape.textCiphertexts == 0 && c.writeIns.isNone &&
        (style.display.getD "city" []).map Subtype.val == ["no","yes"] &&
        d.election.policy.rules.any (fun r => Cbor.encode r == modeRule) do
      throw (IO.userError "filed candidate, signed policy or mark-only layout changed")
  let ordinary := { registered with optionKind := "candidate" }
  let _ ← IO.ofExcept (check (raw ordinary) caps)
  for (label, c) in [
      ("declaration without authorization", { ordinary with modes := [] }),
      ("filed option without declaration", { registered with declaration := .array [] }),
      ("missing candidate", { registered with refs := [] }),
      ("unknown candidate", { registered with refs := ["pat"] }),
      ("multiple candidates", { registered with refs := ["kim","lee"] }),
      ("filed option on measure", { registered with contestKind := "measure" }),
      ("extra mark slot", { registered with declaration := descriptor "registered" 1 0 }),
      ("text budget", { registered with declaration := descriptor "registered" 0 1 }),
      ("duplicate mode", { registered with modes := ["registered","registered"] })] do
    refuse label "definition.invalid" (check (raw c) caps)
  refuse "open mode in sum-only reader" "class.unsupported"
    (check (raw { registered with modes := ["open","registered"] }) caps)
  refuse "counter mode unavailable" "class.unsupported"
    (check (raw { registered with modes := ["registered","counter"] }) preview)
  let openText := { ordinary with
    openPath := true, modes := ["registered","open"], declaration := descriptor "open" 1 1 }
  let _ ← IO.ofExcept (check (raw openText) preview)
  refuse "free text without open mode" "definition.invalid"
    (check (raw { openText with modes := ["registered"] }) preview)
  refuse "filed option in open-text contest" "definition.invalid"
    (check (raw { openText with optionKind := "write-in" }) preview)
  refuse "replaced pinned policy" "row.body-digest"
    (Definition.read caps .test (ContestProof.digest (raw registered)) (raw { registered with modes := [] }))
  IO.println "Pinned registered candidates retain their references and ordinary mark columns."
