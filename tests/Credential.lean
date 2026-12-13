import SafeVote.Format2.Credential

/-! Synthetic keys test the canonical reader and authority separation only.
    The fixed PRF credential is independently derived by chapter-five.ts.
    The remaining structural controls use placeholder ML-DSA bytes. -/

open SafeVote SafeVote.Format2 SafeVote.Profile SafeVote.Cbor

private def pinned (raw : Bytes) : Digest := ⟨sha raw, Log.sha_size _⟩

private def prf := Token.of "voter-hybrid-prf"
private def hybrid := Token.of "voter-hybrid"
private def web := Token.of "webauthn-es256"
private def permitted := [prf, hybrid]

private def ml := zeros 1952
private def mlOther := ml.set! 0 1
private def ec (negate : Bool) : Bytes :=
  let c := Sig.Ecdsa.P384
  (⟨#[4]⟩ : Bytes) ++ fixed 48 c.Gx ++ fixed 48 (if negate then c.p - c.Gy else c.Gy)
private def key := ml ++ ec false
private def other := mlOther ++ ec true

private def body (kind : Token) (pub : Bytes) (rp : List Value := []) :=
  Cbor.encode (.array [.text kind.val, .bytes pub, .array rp])

private def reject (raw : Bytes) (code : String) (allowed := permitted)
    (authorities : List Bytes := []) (expected := pinned raw) : IO Unit := do
  match Credential.read allowed authorities expected raw with
  | .ok _ => throw (IO.userError s!"accepted credential expecting {code}")
  | .error reason => unless reason == code do throw (IO.userError s!"expected {code}, got {reason}")

private def fixedPrf : IO Unit := do
  let lines ← IO.FS.lines "tests/fixtures/credential-registry.txt"
  let [packed, _, _] := lines.toList | throw (IO.userError "incomplete Chapter 5 fixture")
  let some raw := Log.readBase64 packed.toUTF8 | throw (IO.userError "invalid PRF credential base64")
  let id := pinned raw
  unless Hash.Sha256.Hex.encode id.val == "b0b71be91d56da130c808558766f508e32cd07dbfa2698180b8dfa0f6ca45f35" do
    throw (IO.userError "fixed PRF credential ID differs")
  let .ok c := Credential.read [prf] [] id raw | throw (IO.userError "fixed PRF credential refused")
  unless c.ctype == prf && Credential.codec.encode c == raw do
    throw (IO.userError "fixed PRF credential round trip differs")

def main : IO Unit := do
  fixedPrf
  for kind in permitted do
    -- Independent literal headers for array(3), text, bstr(2049), array(0).
    let raw := (⟨#[0x83, (0x60 + kind.val.utf8ByteSize).toUInt8]⟩ : Bytes) ++ kind.val.toUTF8 ++
      ⟨#[0x59, 0x08, 0x01]⟩ ++ key ++ ⟨#[0x80]⟩
    for suffix in [ByteArray.empty, zeros 48] do
      let .ok c := Credential.read permitted [other ++ suffix] (pinned raw) raw
        | throw (IO.userError "valid hybrid credential refused")
      unless c.ctype == kind && c.pub.val == key && Credential.codec.encode c == raw do
        throw (IO.userError "credential fields or bytes changed")
      for conflict in [key, ml ++ ec true, mlOther ++ ec false] do
        reject raw "credential.type" permitted [other, conflict ++ suffix]
    reject raw "credential.type" []
    reject raw "credential.type" (permitted.erase kind)
    reject raw "credential.type" permitted [other.push 0]
    reject raw "row.body-digest" permitted [] (pinned (raw.push 0))
    reject (raw.push 0) "encoding.trailing"
    reject (⟨#[0x98, 3]⟩ ++ raw.extract 1 raw.size) "encoding.not-shortest"
    reject (body kind key [.bytes (zeros 32)]) "encoding.shape"
    reject (body kind key [.bytes (zeros 31)]) "encoding.shape"
    reject (body kind key [.bytes (zeros 32), .bytes (zeros 32)]) "encoding.shape"
    reject (Cbor.encode (.array [.text kind.val, .bytes key])) "encoding.shape"
    reject (Cbor.encode (.array [.text kind.val, .bytes key, .bytes .empty])) "encoding.shape"
    reject (body kind (key.extract 0 2048)) "encoding.shape"
    reject (body kind (key.push 0)) "encoding.shape"
    reject (body kind (key.set! 1952 2)) "credential.type"
    reject (body kind (ml ++ ⟨#[4]⟩ ++ zeros 96)) "credential.type"
  let platform := body web (zeros 65) [.bytes (zeros 32)]
  reject platform "credential.type"
  reject platform "class.unsupported" [web]
  reject (body web key) "class.unsupported" [web]
  let unknown := Token.of "other"
  reject (body unknown key) "credential.type" [unknown]
  reject (zeros (headerLimit + 1)) "row.oversize" permitted [] (pinned .empty)
  IO.println "Draft credential reader and authority key separation passed"
