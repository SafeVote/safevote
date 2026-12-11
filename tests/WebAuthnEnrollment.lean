import SafeVote.Format2.WebAuthnEnrollment

open SafeVote SafeVote.Format2 SafeVote.Profile WebAuthnEnrollment

private def unwrap {α} : Check α → IO α
  | .ok r => pure r
  | .error s => throw (IO.userError s)

private def refused {α} (r : Check α) (code : String) : IO Unit := do
  match r with
  | .error c => unless c == code do throw (IO.userError ("unexpected refusal: " ++ c))
  | .ok _ => throw (IO.userError ("expected " ++ code))

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid test digest")

def main (args : List String) : IO Unit := do
  let vectors ← match args with
    | [] => IO.Process.run {cmd := "node", args := #["tests/generate-webauthn-ballot.ts", "--enrollment"]}
    | [file] => IO.FS.readFile file
    | _ => throw (IO.userError "expected one optional public vector file")
  let fields ← (vectors.trimAscii.toString.splitOn "\n").mapM fun s => do
    let some b := Log.readBase64 s.toUTF8 | throw (IO.userError "bad fixture encoding")
    pure b
  let pin::code::input::raw::approved::handle::proposed::nonce::cred::assertion::earlier::controls := fields
    | throw (IO.userError "missing verified opening or proof of possession")
  let pin ← digest pin
  let code ← digest code
  let handle ← digest handle
  let proposed ← digest proposed
  let nonce ← digest nonce
  let approved ← digest approved
  let x ← unwrap (AdmissionWire.read input)
  let v ← unwrap (AdmissionReport.verify .test pin code x false)
  let p ← unwrap (policy v approved raw)
  let _ ← unwrap (verify v p handle proposed nonce cred assertion)
  refused (policy v pin raw) "enrollment.policy"
  refused (policy v approved (raw.push 0)) "enrollment.policy"
  refused (verify v p code proposed nonce cred assertion) "enrollment.account"
  refused (verify v p handle proposed pin cred assertion) "credential.webauthn"
  refused (verify v p handle proposed nonce (cred.push 0) assertion) "row.body-digest"
  refused (verify v p handle proposed nonce cred (assertion.push 0)) "credential.webauthn"
  let prefixInput ← unwrap (AdmissionWire.read earlier)
  let prefixCheck ← unwrap (AdmissionReport.verify .test pin code prefixInput false)
  let samePolicy ← unwrap (policy prefixCheck approved raw)
  unless prefixCheck.timeline.checkpoint.checkpoint.size < v.timeline.checkpoint.checkpoint.size do
    throw (IO.userError "expected earlier signed head of same election")
  refused (verify prefixCheck samePolicy handle proposed nonce cred assertion) "credential.webauthn"
  -- Every control must first pass full pinned admission verification.
  let rec check (rest : List Bytes) (remaining : Nat) : IO Unit := do
    match rest, remaining with
    | [], 0 => pure ()
    | p::c::packet::tail,n+1 =>
      let r ← unwrap (AdmissionWire.read packet)
      let other ← unwrap (AdmissionReport.verify .test (← digest p) (← digest c) r false)
      if n = 0 then
        let retained ← unwrap (policy other approved raw)
        refused (verify other retained handle proposed nonce cred assertion) "credential.webauthn"
      else
        refused (policy other approved raw) "enrollment.policy"
      check tail n
    | _,_ => throw (IO.userError "unexpected number of control elections")
  check controls 7
  IO.println "Verified election-bound ES256 enrollment and refused ambiguous, amended and unpinned policy references."
