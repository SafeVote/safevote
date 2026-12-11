import SafeVote.Log.Text
import SafeVote.Profile.Checked
import SafeVote.Sig.Ed25519

/-! # OpenSSH signatures over observer statements

The synthetic observer profile fixes every choice in OpenSSH's PROTOCOL.sshsig:
version 1, a plain Ed25519 key, an empty reserved field, SHA-512 and the
observer namespace. The caller must independently pin the returned key and
check the statement's contents. -/

namespace SafeVote.Format2.ObserverSignature
open Profile

def scope : Bytes := "safevote-observer-history-v1".toUTF8

/-- Identity and source are independently supplied, NUL-free ASCII names. -/
def trustCode (identity source key : Bytes) : Bytes :=
  sha (scope.push 0 ++ identity.push 0 ++ source.push 0 ++ key)

private def field (b : Bytes) : Bytes := word b.size ++ b
private def magic := "SSHSIG".toUTF8
private def algorithm := field "ssh-ed25519".toUTF8
private def context := field scope ++ field .empty ++ field "sha512".toUTF8

/-- SSHSIG signs these bytes, without the blob version or public key. -/
def signedData (statement : Bytes) : Bytes :=
  magic ++ context ++ field (Sig.Sha512.sha512 statement)

/-- Reconstruct every length and tag. OpenSSH's ssh-keygen emits lines of
    70 base64 characters, with a shorter last line and an LF after the footer. -/
def encode (key signature : Bytes) : Bytes := Id.run do
  let binary := magic ++ word 1 ++ field (algorithm ++ field key) ++ context ++
    field (algorithm ++ field signature)
  let body := Log.base64 binary
  let mut out := "-----BEGIN SSH SIGNATURE-----\n".toUTF8
  for i in [0:(body.size + 69) / 70] do
    out := (out ++ body.extract (70 * i) (70 * i + 70)).push 10
  return out ++ "-----END SSH SIGNATURE-----\n".toUTF8

/-- Only two fields vary. Take candidate bytes from their fixed offsets,
    never from an untrusted length. The complete armor is compared below. -/
private def candidate (armor : Bytes) : Option (Bytes × Bytes) := do
  guard (armor.size == 326)
  let [_, a, b, c, d, _, _] := Log.splitBytes armor 10 | none
  let blob ← Log.readBase64 (a ++ b ++ c ++ d)
  guard (blob.size == 198)
  -- Magic, version, outer key length, algorithm string and inner key length.
  let start := magic.size + 4 + 4 + algorithm.size + 4
  return (blob.extract start (start + 32), blob.extract (blob.size - 64) blob.size)

def verify (statement armor : Bytes) : Check Bytes := do
  let some (key, signature) := candidate armor | throw "observer.signature"
  require (statement.size ≤ 8192 && key.size == 32 && signature.size == 64 &&
    armor == encode key signature) "observer.signature"
  require (Sig.Ed25519.verify key (signedData statement) signature) "observer.signature"
  return key

theorem verify_ok {statement armor key : Bytes} (ok : verify statement armor = .ok key) :
    key.size = 32 ∧ ∃ signature, signature.size = 64 ∧ armor = encode key signature ∧
      Sig.Ed25519.verify key (signedData statement) signature = true := by
  unfold verify at ok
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

end SafeVote.Format2.ObserverSignature
