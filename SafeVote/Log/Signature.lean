import SafeVote.Log.Note

/-! # Signature types of a signed note

A signed note names a key by a name and a four-byte key ID, and the key's
signature type says how its signatures are made. A type here has three parts:
its identifier, the message its signatures are made over, and a list of
signature schemes. A type with more than one scheme carries one public key and
one signature for each, side by side, and is accepted only if every one of them
verifies the message. That is how a hybrid of two independent schemes is
expressed. A composite, whose halves sign a value made from the message and
not the message itself, is one scheme with one verifier, and so a type of one
part.

The schemes are the signature primitives. The verifier can check one today,
RSASSA-PSS over SHA-256, which the format 2 draft does not keep. The types in
`types` therefore stand in for the draft's until those can be checked. The
types the C2SP documents assign need Ed25519 (`0x01`, `0x04`) or ML-DSA-44
(`0x06`). They are in `assigned` with their identifiers, message forms and
sizes, over schemes that accept nothing, so each needs only its verifier. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes sha num)

/-- A signature primitive: the exact sizes of its public key and its signature,
    and its verifier. -/
structure Scheme where
  name : String
  keySize : Nat
  signatureSize : Nat
  verify : (key message signature : Bytes) → Bool

/-- RSASSA-PSS (RFC 8017 §8.1) with SHA-256, MGF1 over SHA-256, 32 bytes of salt
    and a 2048-bit modulus. The key is the modulus as 256 bytes, most significant
    first. The public exponent is 65537. -/
def rsaPss : Scheme := ⟨"rsa2048-pss-sha256", 256, 256, SafeVote.Profile.signatureOK⟩

/-- A scheme whose sizes are known and whose signatures this verifier cannot
    check yet. It accepts none, so a key of such a scheme can be named, its key
    ID computed and its verifier key read, and nothing it signs is accepted. -/
def Scheme.unchecked (name : String) (keySize signatureSize : Nat) : Scheme :=
  ⟨name, keySize, signatureSize, fun _ _ _ => false⟩

/-- Ed25519 (RFC 8032): a 32-byte key and a 64-byte signature. Not checked yet. -/
def ed25519 : Scheme := .unchecked "ed25519" 32 64

/-- ML-DSA-44 (FIPS 204): a 1312-byte key and a 2420-byte signature. Not checked yet. -/
def mlDsa44 : Scheme := .unchecked "ml-dsa-44" 1312 2420

/-- The schemes this verifier knows. It can check the first, and knows the
    sizes of the others. -/
def schemes : List Scheme := [rsaPss, ed25519, mlDsa44]

/-- What the signatures of a type are made over. -/
inductive Form where
  /-- The text of the note (signed-note, as type `0x01`). -/
  | note
  /-- A time and the lines of the checkpoint under `cosignature/v1`
      (tlog-cosignature, as type `0x04`). The signature follows eight bytes of time. -/
  | cosignature
  /-- The `CosignedSubtree` structure under `subtree/v1`, which names the
      cosigner and leaves out extension lines (tlog-cosignature, as type `0x06`).
      The signature follows eight bytes of time. -/
  | subtree
  deriving DecidableEq

def Form.name : Form → String
  | .note => "note"
  | .cosignature => "cosignature/v1"
  | .subtree => "subtree/v1"

/-- Whether signatures of this form start with eight bytes of time. -/
def Form.timed : Form → Bool
  | .note => false
  | _ => true

/-- A signature type: the identifier that enters the key ID and a verifier key,
    the form of its message, and its schemes. -/
structure SigType where
  id : Bytes
  form : Form
  parts : List Scheme

/-- The size of a public key of the type: the keys of its parts, side by side. -/
def SigType.keySize (t : SigType) : Nat := (t.parts.map Scheme.keySize).sum

/-- The size of a signature of the type: the signatures of its parts, side by side. -/
def SigType.signatureSize (t : SigType) : Nat := (t.parts.map Scheme.signatureSize).sum

/-- The identifier of a type the signed-note document assigns no byte to:
    `0xff`, then a label, then a zero byte. The label names the form and the
    schemes, joined by plus signs. The name of a scheme therefore holds no plus
    sign, so that a type of one scheme never shares an identifier with a type
    of two. -/
def customId (form : Form) (parts : List Scheme) : Bytes :=
  ((ByteArray.empty.push 0xff) ++
    ascii ("SafeVote/note-1/" ++ form.name ++ "/" ++ "+".intercalate (parts.map Scheme.name))).push 0

/-- The type with these schemes and this form, under its `customId`. -/
def SigType.custom (form : Form) (parts : List Scheme) : SigType := ⟨customId form parts, form, parts⟩

/-- The types the verifier accepts unless it is given another list. -/
def types : List SigType :=
  [.custom .note [rsaPss], .custom .cosignature [rsaPss], .custom .subtree [rsaPss]]

/-- The types the C2SP documents assign a byte to and a checkpoint may carry:
    `0x01`, an Ed25519 signature of the log over the note; `0x04`, a
    timestamped Ed25519 cosignature; and `0x06`, a timestamped ML-DSA-44
    cosignature. Their schemes are not checked yet, so none of them is accepted. -/
def assigned : List SigType :=
  [⟨⟨#[0x01]⟩, .note, [ed25519]⟩, ⟨⟨#[0x04]⟩, .cosignature, [ed25519]⟩,
    ⟨⟨#[0x06]⟩, .subtree, [mlDsa44]⟩]

/-- The key ID of signed-note: the first four bytes of the SHA-256 of the key
    name, a newline, the type identifier and the public key. -/
def keyId (name : Bytes) (t : SigType) (key : Bytes) : Bytes :=
  (sha (name.push 0x0a ++ t.id ++ key)).extract 0 4

/-- The scheme, key and signature of each part: consecutive slices of the sizes
    the schemes fix. -/
def slices : List Scheme → Bytes → Bytes → List (Scheme × Bytes × Bytes)
  | [], _, _ => []
  | s :: rest, key, signature =>
    (s, key.extract 0 s.keySize, signature.extract 0 s.signatureSize) ::
      slices rest (key.extract s.keySize key.size)
        (signature.extract s.signatureSize signature.size)

/-- Whether a key and a signature of a type verify a message: the type has a
    part, both have exactly the size the parts fix, and every part verifies. -/
def partsOK (t : SigType) (key message signature : Bytes) : Bool :=
  !t.parts.isEmpty && key.size == t.keySize && signature.size == t.signatureSize &&
    (slices t.parts key signature).all fun part => part.1.verify part.2.1 message part.2.2

/-- The message of the `cosignature/v1` form: the label, the time and the text
    of the checkpoint, which is its origin, size, root and extension lines. -/
def cosignatureMessage (time : Nat) (text : Bytes) : Bytes :=
  (ascii "cosignature/v1\ntime " ++ decimal time).push 0x0a ++ text

/-- The `CosignedSubtree` structure of the `subtree/v1` form. -/
def subtreeMessage (cosigner : Bytes) (time : Nat) (origin : Bytes) (start stop : Nat)
    (hash : Bytes) : Bytes :=
  (ascii "subtree/v1\n").push 0 ++ bigEndian 1 cosigner.size ++ cosigner ++ bigEndian 8 time ++
    bigEndian 1 origin.size ++ origin ++ bigEndian 8 start ++ bigEndian 8 stop ++ hash

/-- The message a signature of this form is made over, for the signer `name`
    and the checkpoint `c` whose text is `text`. -/
def message (form : Form) (name : Bytes) (time : Nat) (c : Checkpoint) (text : Bytes) : Bytes :=
  match form with
  | .note => text
  | .cosignature => cosignatureMessage time text
  | .subtree => subtreeMessage name time c.origin 0 c.size c.root

/-- The time at the head of a signature of a timed form. -/
def stamp (signature : Bytes) : Option Nat :=
  if signature.size < 8 then none
  else
    let time := num (signature.extract 0 8)
    if time ≤ maxNumber then some time else none

/-- A verifier key: a signature type and the public key material of its parts. -/
structure Key where
  type : SigType
  material : Bytes

/-- The public key of each part of a key, in order. -/
def Key.parts (key : Key) : List Bytes :=
  (slices key.type.parts key.material ByteArray.empty).map (·.2.1)

/-- Whether the signature of a line verifies under a key of the signer `name`
    for the checkpoint `c` whose text is `text`. -/
def lineOK (name : Bytes) (key : Key) (c : Checkpoint) (text signature : Bytes) : Bool :=
  if key.type.form.timed then
    (stamp signature).any fun time =>
      partsOK key.type key.material (message key.type.form name time c text)
        (signature.extract 8 signature.size)
  else partsOK key.type key.material (message key.type.form name 0 c text) signature

/-- The first type of a list whose identifier starts these bytes and whose key
    size is what remains, with the key material. -/
def readKey (known : List SigType) (b : Bytes) : Option Key :=
  (known.find? fun t => b.extract 0 t.id.size == t.id && b.size == t.id.size + t.keySize).map
    fun t => ⟨t, b.extract t.id.size b.size⟩

private def hexDigit (c : UInt8) : Option Nat :=
  if 0x30 ≤ c && c ≤ 0x39 then some (c.toNat - 0x30)
  else if 0x61 ≤ c && c ≤ 0x66 then some (c.toNat - 0x61 + 10)
  else none

/-- A verifier key of signed-note, `<name>+<key ID in hex>+<base64 of type and
    key>`, read against a list of types. The key ID must be the one `keyId`
    computes. -/
def readVkey (known : List SigType) (b : Bytes) : Option (Bytes × Key) := do
  let plus ← (List.range b.size).find? fun i => b[i]! == 0x2b
  let name := b.extract 0 plus
  let id := b.extract (plus + 1) (plus + 9)
  guard (keyName name && id.size == 8 && b.size > plus + 9 && b[plus + 9]! == 0x2b)
  let digits ← id.data.toList.mapM hexDigit
  let key ← (readBase64 (b.extract (plus + 10) b.size)).bind (readKey known)
  guard (num (keyId name key.type key.material) == digits.foldl (· * 16 + ·) 0)
  return (name, key)

private def hexChar (n : Nat) : UInt8 := if n < 10 then (0x30 + n).toUInt8 else (0x61 + n - 10).toUInt8

/-- The verifier key of signed-note for a key of the signer `name`, or `none`
    if the name is not a key name or the key does not have the size its type
    fixes. -/
def vkey (name : Bytes) (key : Key) : Option Bytes :=
  if keyName name && key.material.size == key.type.keySize then
    let id := keyId name key.type key.material
    let hex : Bytes := ⟨id.data.flatMap fun b => #[hexChar (b.toNat / 16), hexChar (b.toNat % 16)]⟩
    some ((name.push 0x2b ++ hex).push 0x2b ++ base64 (key.type.id ++ key.material))
  else none

end SafeVote.Log
