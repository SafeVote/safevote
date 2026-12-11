import SafeVote.Log.Text
import SafeVote.Format2.PacketReader
import SafeVote.Profile.Checked
import SafeVote.Sig.Ed25519

/-! # OpenSSH signatures over observer statements

The synthetic observer profile fixes every choice in OpenSSH's PROTOCOL.sshsig:
version 1, a plain Ed25519 key, an empty reserved field, SHA-512 and the
history or election-office namespace. The caller must independently pin the returned key and
check the statement's contents. -/

namespace SafeVote.Format2.ObserverSignature
open Profile

inductive Purpose where
  | history | approval

def scope : Purpose → Bytes
  | .history => "safevote-observer-history-v1".toUTF8
  | .approval => "safevote-observer-authorization-v1".toUTF8

/-- Identity and source are independently supplied, NUL-free ASCII names. -/
def trustCode (identity source key : Bytes) : Bytes :=
  sha ((scope .history).push 0 ++ identity.push 0 ++ source.push 0 ++ key)

private def field (b : Bytes) : Bytes := word b.size ++ b
private def magic := "SSHSIG".toUTF8
private def algorithm := field "ssh-ed25519".toUTF8
private def context (p : Purpose) (hashName : Bytes) :=
  field (scope p) ++ field .empty ++ field hashName

private def signedHash (p : Purpose) (hashName digest : Bytes) : Bytes :=
  magic ++ context p hashName ++ field digest

/-- SSHSIG signs these bytes, without the blob version or public key. -/
def signedDataFor (p : Purpose) (statement : Bytes) : Bytes :=
  signedHash p "sha512".toUTF8 (Sig.Sha512.sha512 statement)

/-- Reconstruct every length and tag. OpenSSH's ssh-keygen emits lines of
    70 base64 characters, with a shorter last line and an LF after the footer. -/
def encodeFor (p : Purpose) (key signature : Bytes) : Bytes := Id.run do
  let binary := magic ++ word 1 ++ field (algorithm ++ field key) ++ context p "sha512".toUTF8 ++
    field (algorithm ++ field signature)
  let body := Log.base64 binary
  let mut out := "-----BEGIN SSH SIGNATURE-----\n".toUTF8
  for i in [0:(body.size + 69) / 70] do
    out := (out ++ body.extract (70 * i) (70 * i + 70)).push 10
  return out ++ "-----END SSH SIGNATURE-----\n".toUTF8

/-- Only two fields vary. Take candidate bytes from their fixed offsets,
    never from an untrusted length. The complete armor is compared below. -/
private def candidate (armor : Bytes) : Option (Bytes × Bytes) := do
  guard (armor.size ≤ 512)
  let [_, a, b, c, d, _, _] := Log.splitBytes armor 10 | none
  let blob ← Log.readBase64 (a ++ b ++ c ++ d)
  guard (blob.size == 198 || blob.size == 204)
  -- Magic, version, outer key length, algorithm string and inner key length.
  let start := magic.size + 4 + 4 + algorithm.size + 4
  return (blob.extract start (start + 32), blob.extract (blob.size - 64) blob.size)

def verifyFor (p : Purpose) (statement armor : Bytes) : Check Bytes := do
  let some (key, signature) := candidate armor | throw "observer.signature"
  require (statement.size ≤ 8192 && key.size == 32 && signature.size == 64 &&
    armor == encodeFor p key signature) "observer.signature"
  require (Sig.Ed25519.verify key (signedDataFor p statement) signature) "observer.signature"
  return key

theorem verifyFor_ok {p : Purpose} {statement armor key : Bytes} (ok : verifyFor p statement armor = .ok key) :
    key.size = 32 ∧ ∃ signature, signature.size = 64 ∧ armor = encodeFor p key signature ∧
      Sig.Ed25519.verify key (signedDataFor p statement) signature = true := by
  unfold verifyFor at ok
  split at ok
  · rename_i candidateKey signature _
    obtain ⟨_, bound, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, valid, returned⟩ := Checked.bind_ok.mp ok
    have parts := Checked.require_ok.mp bound
    simp only [Bool.and_eq_true, beq_iff_eq] at parts
    obtain ⟨⟨⟨_, size⟩, length⟩, canonical⟩ := parts
    rw [← Checked.pure_ok.mp returned]
    exact ⟨size, signature, length, canonical, Checked.require_ok.mp valid⟩
  · cases ok

/-- The office compares the exact signed statement even when OpenSSH officers
    selected different hash algorithms or rewrapped the same armor. The public
    client profile above continues to require its fixed SHA-512 encoding. -/
def verifyOffice (key statement armor : Bytes) : Check Unit := do
  require (key.size == 32 && statement.size ≤ 8192 && armor.size ≤ 4096) "observer.signature"
  let some text := String.fromUTF8? armor | throw "observer.signature"
  let some body := text.dropPrefix? "-----BEGIN SSH SIGNATURE-----\n" | throw "observer.signature"
  let some body := body.dropSuffix? "-----END SSH SIGNATURE-----\n" | throw "observer.signature"
  let some blob := Log.readBase64 (body.toString.replace "\n" "").toUTF8 | throw "observer.signature"
  let header := magic ++ word 1 ++ field (algorithm ++ field key) ++ field (scope .approval)
  require (blob.extract 0 header.size == header) "observer.signature"
  let read : PacketReader.Reader (Bytes × Bytes × Bytes) := do
    return (← PacketReader.frame 4096, ← PacketReader.frame 6, ← PacketReader.frame 83)
  let ((_, hashName, sigBlob), endPos) ← read.run {input := blob, pos := header.size}
  let signature := sigBlob.extract (algorithm.size + 4) sigBlob.size
  require (endPos.pos == blob.size && signature.size == 64 &&
    sigBlob == algorithm ++ field signature) "observer.signature"
  let digest ← if hashName == "sha256".toUTF8 then pure (sha statement)
    else if hashName == "sha512".toUTF8 then pure (Sig.Sha512.sha512 statement)
    else throw "observer.signature"
  -- OpenSSH reads the reserved blob field and recreates it empty in the signed
  -- preimage. The independently retained file digest covers its original bytes.
  require (Sig.Ed25519.verify key (signedHash .approval hashName digest) signature)
    "observer.signature"

def verify := verifyFor .history
def encode := encodeFor .history
def signedData := signedDataFor .history

theorem verify_ok {statement armor key : Bytes} (ok : verify statement armor = .ok key) :
    key.size = 32 ∧ ∃ signature, signature.size = 64 ∧ armor = encode key signature ∧
      Sig.Ed25519.verify key (signedData statement) signature = true :=
  verifyFor_ok (p := .history) ok

end SafeVote.Format2.ObserverSignature
