import SafeVote.Format2.Decision
import SafeVote.Format2.Definition

/-! Single decision rows from the closed election fixture. A valid decision
    still needs a target in the admitted history and a position before close. -/
open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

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

private def caps : Definition.Caps := {Definition.profileCaps with roll := 3}

-- Change only acceptance in the definition. These new test pins have no
-- accompanying ceremony or lock, so exercise the definition reader alone.
private def policyTests (value : Value) (original : Digest) : IO Unit := do
  let .array fields := value | throw (IO.userError "expected definition")
  let some (Value.array policy) := fields[11]? | throw (IO.userError "expected policy")
  let changed := fun name => Cbor.encode (.array (fields.set 11 (.array (policy.set 2 (.text name)))))
  let reviewed := changed "reviewed"
  let read := Definition.read caps .test
  refused (read original reviewed) "row.body-digest"
  let d ← unwrap (read (ContestProof.digest reviewed) reviewed)
  let .array rules := d.election.rules | throw (IO.userError "missing rules")
  let some (Value.array [.text "acceptance", .text "reviewed"]) := rules[9]?
    | throw (IO.userError "rule summary lost reviewed acceptance")
  unless d.election.policy.acceptance == .reviewed do throw (IO.userError "wrong acceptance")
  let invalid := changed "automatic"
  refused (read (ContestProof.digest invalid) invalid) "definition.invalid"

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/closed.txt"
  let fields ← lines.mapM fun s => do
    let some raw := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure raw
  let get (i : Nat) := do
    let some raw := fields[i]? | throw (IO.userError s!"missing field {i}")
    return raw
  let entry (i : Nat) := do unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ (← get i))
  let pin ← digest (← get 1)
  let d ← unwrap (Definition.read caps .test pin (← get 0))
  unless d.election.policy.acceptance == .auto do throw (IO.userError "wrong auto policy")
  policyTests d.value pin
  let code ← digest (← get 2)
  let a := d.election.authorities
  let verify := Decision.verify a 1 code
  -- Zero-based fields 39 and 44 of --fixed-vectors --closed, signed by canvass member zero.
  let wire ← get 39
  let e ← unwrap (LogEntry.decode ⟨16,Log.maxEntryBytes⟩ wire)
  let raw ← get 44
  let reject ← unwrap (verify e raw)
  let [.bytes handle, .array [.bytes target], .text "rejected"] := e.publicFields
    | throw (IO.userError "rejected decision public fields changed")
  let hex := Hash.Sha256.Hex.encode
  unless hex (sha wire) == "6fe3bf5ad5ba702cc61f812dc6ef4e35fb08d3b336fbdd821d7df3862354385a" &&
      hex (sha raw) == "a61af3b8ffc43d75498ca28fd1484b831ae64bb25018558fb7aa6e2c71a914d5" &&
      hex e.id.val == "502d712fcdd6cec769c891d98393effea5eace3aef049442df7eaea0a3b45fbd" &&
      sha (Decision.signingInput 1 code reject.body) == e.id.val && handle == fixed 32 1234 &&
      hex target == "bab54cc96f271d66d52587f1d4e6bc3863d693aaa978cca38becd01729cad6aa" &&
      LogEntry.codec.encode e == wire do throw (IO.userError "signed decision fixture changed")
  let check := Decision.verifyWith a reject.valid 1 code
  let cure ← unwrap (check (← entry 40) (← get 45))
  let withdraw ← unwrap (check (← entry 41) (← get 46))
  let tracker := (← entry 19).id
  unless reject.body.member == 0 && reject.body.tracker == some tracker &&
      reject.body.status.val == "rejected" && reject.body.reason.val == "reason.affidavit" &&
      cure.body.status.val == "cured" && cure.body.tracker == some tracker &&
      cure.body.handle == reject.body.handle && withdraw.body.status.val == "not-counted" &&
      withdraw.body.reason.val == "reason.withdrawn" && withdraw.body.tracker.isNone &&
      withdraw.body.handle != reject.body.handle && Decision.codec.encode reject.body == raw do
    throw (IO.userError "wrong decision projection")

  -- Independent signed examples from the generator. Another handle's
  -- tracker passes this layer only and is refused by the target lookup.
  refused (check (← entry 60) (← get 61)) "decision.signature"
  let other ← unwrap (check (← entry 62) (← get 63))
  unless other.body.handle == reject.body.handle && other.body.tracker == some (← entry 18).id do
    throw (IO.userError "wrong cross-handle test vector")
  refused (check (← entry 64) (← get 65)) "decision.target"
  refused (check (← entry 66) (← get 67)) "encoding.shape"
  refused (check {e with critical := false} raw) "encoding.shape"
  refused (check {e with version := 2} raw) "row.unknown-critical"
  refused (check {e with rowType := .of "roll-amend"} raw) "row.unknown-critical"
  refused (check e (← get 45)) "row.body-digest"
  refused (check {e with id := tracker} raw) "row.id"
  refused (Decision.verify a 1 pin e raw) "row.id"
  refused (check {e with publicFields := Decision.publicFields withdraw.body} raw) "row.public"
  refused (check {e with publicFields := [.bytes reject.body.handle.val, .bytes tracker.val,
    .text "rejected"]} raw) "row.public"
  let rebound := fun b => check {e with bodyDigest := ContestProof.digest b} b
  -- Member index and signature are outside the row id but inside its body digest.
  refused (rebound (Decision.codec.encode {reject.body with member := 1})) "decision.signature"
  refused (rebound (Decision.codec.encode {reject.body with member := 18446744073709551615}))
    "decision.signature"
  refused (rebound (Decision.codec.encode {reject.body with signature := cure.body.signature}))
    "decision.signature"
  let shortSig := Value.array [.uint 0, .bytes .empty]
  refused (rebound (Cbor.encode (.array (Decision.statement reject.body ++ [shortSig]))))
    "decision.signature"
  let malformed := Value.array [.bytes reject.body.handle.val, .array [.bytes tracker.val,
    .bytes tracker.val], .text "rejected", .text "reason.affidavit", shortSig]
  refused (rebound (Cbor.encode malformed)) "limits.exceeded"
  refused (check e (zeros (headerLimit + 1))) "row.oversize"
  IO.println "Decision rows bound the selected canvass signer, public target class and registered reason."
