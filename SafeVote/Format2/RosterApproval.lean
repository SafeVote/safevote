import SafeVote.Profile.Checked
import SafeVote.Sig.Ed25519
import SafeVote.Log.Text
import Lean.Data.Json

/-! # Registrar approval of a proposed rehearsal roll

The operator independently pins the issuer, election reference, current
revision and roster digest. The reviewed proposal supplies the other three
digests. No field is taken from the detached signature. -/
namespace SafeVote.Format2.RosterApproval
open Profile
open Lean (Json toJson)

structure Request where
  issuer : Bytes
  reference : Bytes
  roster : Bytes
  definition : Bytes
  roll : Bytes
  election : Bytes
  revision : Nat
  issued : Nat

def lifetime : Nat := 900

/-- UTF-8 with literal LF endings so the registrar can inspect the signed file. -/
def statement (r : Request) : Bytes :=
  let hex := Hash.Sha256.Hex.encode
  String.toUTF8 <| String.intercalate "\n" [
    "safevote-test-roster-approval-v1", "issuer " ++ hex r.issuer,
    "reference " ++ hex r.reference, "revision " ++ toString r.revision,
    "roster " ++ hex r.roster, "definition " ++ hex r.definition,
    "roll " ++ hex r.roll, "election " ++ hex r.election,
    "issued " ++ toString r.issued, "expires " ++ toString (r.issued + lifetime), ""]

def verify (r : Request) (now : Nat) (signature : Bytes) : Check Unit := do
  require (0 < r.revision && r.revision ≤ Log.maxNumber) "roster.revision"
  require (r.issued ≤ now && now < r.issued + lifetime &&
    r.issued + lifetime ≤ Log.maxNumber) "roster.time"
  require (Sig.Ed25519.verify r.issuer (statement r) signature) "roster.signature"

/-- Successful verification uses the pinned key and exact statement, and
    the supplied time lies inside the signed half-open interval. -/
theorem verify_ok {r : Request} {now : Nat} {sig : Bytes}
    (ok : verify r now sig = .ok ()) :
    0 < r.revision ∧ r.revision ≤ Log.maxNumber ∧ r.issued ≤ now ∧
    now < r.issued + lifetime ∧ r.issued + lifetime ≤ Log.maxNumber ∧
    Sig.Ed25519.verify r.issuer (statement r) sig = true := by
  obtain ⟨_, revision, rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, time, signed⟩ := Checked.bind_ok.mp rest
  have hr := Checked.require_ok.mp revision
  have ht := Checked.require_ok.mp time
  simp only [Bool.and_eq_true, decide_eq_true_eq] at hr ht
  exact ⟨hr.1, hr.2, ht.1.1, ht.1.2, ht.2, Checked.require_ok.mp signed⟩

def limit (checking : Bool) : Nat := if checking then 280 else 208

/-- Six 32-byte fields and big-endian uint64 revision and issue time.
    Verification appends the local observation time and raw signature. -/
def run (checking : Bool) (input : Bytes) : Check String := do
  require (input.size == limit checking) "invalid-wire"
  let field := fun i => input.extract i (i + 32)
  let r : Request := ⟨field 0, field 32, field 64, field 96, field 128, field 160,
    num (input.extract 192 200), num (input.extract 200 208)⟩
  require (0 < r.revision && r.revision ≤ Log.maxNumber &&
    r.issued + lifetime ≤ Log.maxNumber) "invalid-wire"
  if checking then
    verify r (num (input.extract 208 216)) (input.extract 216 280)
  return (Json.mkObj [("statement", toJson (String.fromUTF8! (Log.base64 (statement r)))),
    ("expires", toJson (r.issued + lifetime))]).compress

end SafeVote.Format2.RosterApproval
