import SafeVote.Format2.WebAuthnPreview

open SafeVote SafeVote.Format2 SafeVote.Profile

private def failCheck (label : String) (r : Check α) (code : String) : IO Unit := do
  match r with
  | .error why => unless why == code do throw (IO.userError s!"{label} gave {why}")
  | .ok _ => throw (IO.userError s!"accepted {label}")

private def digest (b : Bytes) : IO Digest := do
  if h : b.size = 32 then return ⟨b,h⟩
  throw (IO.userError "invalid test digest")

private def pack (auth client sig : Bytes) : Bytes :=
  Cbor.encode (.array [.bytes auth,.bytes client,.bytes sig])

def main : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/webauthn-ballot.txt"
  let fields ← lines.toList.mapM fun l => do
    let some b := Log.readBase64 l.toUTF8 | throw (IO.userError "bad fixture base64")
    pure b
  let [t,key,a,c,s,wa,wc,ws,oa,oc,os,ua,uc,us,k2,a2,c2,s2] := fields | throw (IO.userError "bad fixture")
  let rp := "vote.example.test"
  let tracker ← digest t
  let credential := fun k => Cbor.encode (.array [.text "webauthn-es256",.bytes k,.array [.bytes (sha rp.toUTF8)]])
  let cred := credential key
  let id : Digest := ⟨sha cred, Log.sha_size _⟩
  unless (WebAuthnPreview.readKey rp id cred).toOption == some key do
    throw (IO.userError "credential reader returned a different key")
  let offCurve := credential (ByteArray.mk (#[4] ++ Array.replicate 64 0))
  let wrongForm := credential (key.set! 0 2)
  for (label, bad) in [("off-curve key", offCurve), ("wrong point form", wrongForm),
      ("trailing credential bytes", cred.push 0)] do
    let candidate ← digest (sha bad)
    failCheck label (WebAuthnPreview.readKey rp candidate bad) "credential.webauthn"
  let verify := WebAuthnPreview.verify rp id tracker cred
  let good := pack a c s
  unless (verify good).isOk do throw (IO.userError "genuine ballot assertion refused")
  let cred2 := credential k2
  unless key != k2 && (WebAuthnPreview.verify rp ⟨sha cred2, Log.sha_size _⟩ tracker cred2 (pack a2 c2 s2)).isOk do
    throw (IO.userError "second registered key or genuine assertion invalid")
  failCheck "wrong voter key" (verify (pack a2 c2 s2)) "credential.webauthn"
  for (label,auth,client,sig) in [("challenge",wa,wc,ws),("origin",oa,oc,os),("UV",ua,uc,us)] do
    unless Sig.Ecdsa.verifyBytes Sig.Ecdsa.P256 Sig.Ecdsa.sha256 Sig.Ecdsa.decodeDer key
        (auth ++ sha client) sig do throw (IO.userError s!"fixture has invalid {label} signature")
    failCheck label (verify (pack auth client sig)) "credential.webauthn"
  failCheck "changed signature" (verify (pack a c (s.set! (s.size-1) (s[s.size-1]! ^^^ 1)))) "credential.webauthn"
  failCheck "DER with suffix" (verify (pack a c (s.push 0))) "credential.webauthn"
  failCheck "assertion with suffix" (verify (good.push 0)) "credential.webauthn"
  failCheck "independent RP" (WebAuthnPreview.verify "elsewhere.example.test" id tracker cred good) "credential.webauthn"
  failCheck "changed credential" (WebAuthnPreview.verify rp id tracker (cred.push 0) good) "row.body-digest"
  failCheck "oversize" (verify (ByteArray.mk (Array.replicate 4214 0))) "limits.exceeded"
  failCheck "deployed reader" (Credential.read [.of "webauthn-es256"] [] id cred) "class.unsupported"
  IO.println "Verified a browser ES256 assertion and refused signed wrong-challenge, wrong-origin and UV-clear controls."
