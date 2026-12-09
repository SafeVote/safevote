import SafeVote.Log.Signature
import SafeVote.Log.Merkle

/-! # Which checkpoints a verifier accepts

A policy names one log and `n` witnesses and asks for the log's signature and
the cosignatures of at least `k` witnesses. A signer, the log or a witness, has
one name and any number of keys, each with its own signature type, and has
signed only if every one of its keys has. Nothing here assumes one key or one
signature for a signer: a witness of the format 2 draft has two keys, and its
two cosignature lines must both verify for it to count.

Every refusal carries a code of `Refusal`, and the checks run in a fixed
order, so two verifiers refuse the same input with the same code. -/

namespace SafeVote.Log
open SafeVote.Profile (Bytes)

/-- A signer: one name and the keys that must all sign. -/
structure Signer where
  name : Bytes
  keys : List Key

/-- A policy: the origin of the log, the log's own signer, the witnesses, and
    how many witnesses must cosign. A threshold of zero asks for the log's
    signature alone, which is what a witness checks before it cosigns. -/
structure Policy where
  origin : Bytes
  log : Signer
  witnesses : List Signer
  threshold : Nat

/-- The name and key ID a signature line of each key of a signer carries. -/
def Signer.refs (s : Signer) : List (Bytes × Bytes) :=
  s.keys.map fun key => (s.name, keyId s.name key.type key.material)

/-- A signer has a cosigner name and at least one key, and every key has the
    size its type fixes. -/
def Signer.ok (s : Signer) : Bool :=
  cosignerName s.name && !s.keys.isEmpty &&
    s.keys.all fun key => !key.type.parts.isEmpty && key.material.size == key.type.keySize

def Policy.signers (p : Policy) : List Signer := p.log :: p.witnesses

/-- A policy is well formed: its origin is a log origin, its signers are well
    formed, no name and key ID stands for two keys, no public key is used
    twice, and it does not ask for more witnesses than it names. A public key
    used twice would let one signature count for two signers, because the
    `cosignature/v1` message does not name its signer. -/
def Policy.ok (p : Policy) : Bool :=
  cosignerName p.origin && p.signers.all Signer.ok && distinct (p.signers.flatMap Signer.refs) &&
    distinct (p.signers.flatMap fun s => s.keys.flatMap Key.parts) &&
    p.threshold ≤ p.witnesses.length

/-- The signature line of a key of the signer `name`: the first with that name
    and the key's ID. -/
def lineFor (name : Bytes) (key : Key) (lines : List Line) : Option Line :=
  lines.find? fun line => line.name == name && line.id == keyId name key.type key.material

/-- A key of the signer has a line and the line verifies. -/
def keySigned (s : Signer) (c : Checkpoint) (text : Bytes) (lines : List Line) (key : Key) : Bool :=
  (lineFor s.name key lines).any fun line => lineOK s.name key c text line.signature

/-- A key of the signer has a line and the line does not verify. -/
def keyFailed (s : Signer) (c : Checkpoint) (text : Bytes) (lines : List Line) (key : Key) : Bool :=
  (lineFor s.name key lines).any fun line => !lineOK s.name key c text line.signature

/-- A signer has signed: it has a key, and every key has a line that verifies. -/
def Signer.signed (s : Signer) (c : Checkpoint) (text : Bytes) (lines : List Line) : Bool :=
  !s.keys.isEmpty && s.keys.all (keySigned s c text lines)

/-- The positions of the witnesses that have signed, in order. -/
def cosigners (p : Policy) (c : Checkpoint) (text : Bytes) (lines : List Line) : List Nat :=
  (List.range p.witnesses.length).filter fun i =>
    p.witnesses[i]?.any fun w => w.signed c text lines

/-- An accepted checkpoint and the positions of the witnesses that cosigned it. -/
structure Verified where
  checkpoint : Checkpoint
  cosigners : List Nat

/-- Go on if a check passed, and refuse with its reason if it did not. -/
def check {α : Type} (ok : Bool) (reason : String) (next : Except String α) : Except String α :=
  if ok then next else .error reason

/-- Verify a signed checkpoint under a policy. In this order: the policy is
    well formed; the note is a signed checkpoint; it is for this log; the log
    signed with every one of its keys; no line under a witness's key fails;
    and at least `threshold` witnesses signed with every one of their keys.
    Lines of keys the policy does not name are ignored. -/
def verifyCheckpoint (p : Policy) (note : Bytes) : Except String Verified :=
  check p.ok Refusal.definition <|
    match readSigned note with
    | none => .error Refusal.checkpoint
    | some (n, c) =>
      check (c.origin == p.origin) Refusal.origin <|
      check (p.log.signed c n.text n.lines) Refusal.signature <|
      check (!p.witnesses.any fun w => w.keys.any (keyFailed w c n.text n.lines))
        Refusal.cosignature <|
      check (decide (p.threshold ≤ (cosigners p c n.text n.lines).length)) Refusal.quorum <|
      .ok ⟨c, cosigners p c n.text n.lines⟩

/-- Check a receipt offline: the entry is no longer than a log entry may be,
    the checkpoint verifies under the policy, and the proof shows that `entry`
    is entry `index` of the log the checkpoint commits to. -/
def verifyReceipt (p : Policy) (entry : Bytes) (index : Nat) (proof : List Bytes) (note : Bytes) :
    Except String Verified :=
  check (decide (entry.size ≤ maxEntryBytes)) Refusal.oversize <|
    match verifyCheckpoint p note with
    | .error e => .error e
    | .ok v =>
      check (verifyInclusion index v.checkpoint.size (leafHash entry) proof v.checkpoint.root)
        Refusal.inclusion (.ok v)

/-- Check that a later checkpoint only appends to an earlier one: both are of
    one log, they do not give one size two roots, and the proof shows that the
    entries of the earlier are the first entries of the later. -/
def verifyAppend (older newer : Checkpoint) (proof : List Bytes) : Except String Unit :=
  check (older.origin == newer.origin) Refusal.origin <|
  check (!(older.size == newer.size && older.root != newer.root)) Refusal.conflict <|
  check (verifyConsistency older.size newer.size older.root newer.root proof) Refusal.consistency <|
  .ok ()

/-- The times the lines of a signer's keys carry, in the order of its keys:
    `none` for a key whose type is not timed or that has no line. -/
def Signer.times (s : Signer) (lines : List Line) : List (Option Nat) :=
  s.keys.map fun key =>
    if key.type.form.timed then (lineFor s.name key lines).bind fun line => stamp line.signature
    else none

end SafeVote.Log
