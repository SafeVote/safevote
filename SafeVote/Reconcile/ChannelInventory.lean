import SafeVote.Reconcile.WitnessedSelection
import SafeVote.Sig.Ed25519

/-! Closed, privately witnessed channel inventories for the synthetic test profile.
The caller obtains each custodian's public key and final digest independently.
Only the remote ballots carry Format 2 admission proofs. -/
namespace SafeVote.Reconcile.ChannelInventory
open Format2 Selection WitnessedSelection
open Profile (Bytes Cipher sha)
open Cbor (Value)

def offices : List Channel := [.mail, .inPerson, .backup, .provisional]

def rows (s : Snapshot) (channel : Channel) : List Submission :=
  s.submissions.filter fun a => a.row.channel == channel

private def channelLabel : Channel → String
  | .remote => "remote"
  | .mail => "mail"
  | .inPerson => "in-person"
  | .backup => "backup"
  | .provisional => "provisional"

private def entry (a : Submission) : Value :=
  let r := a.row
  .array [.text r.election, .text r.id, .text r.person, .text r.district, .text r.style,
    .text (channelLabel r.channel), .text r.token, .text (toString r.epoch),
    .text (toString r.serial), .text (toString r.received),
    .array (a.vector.map ContestProof.ciphertext)]

private def verdict (r : Review) : Value :=
  .array [.text r.election, .text r.ballot, .text r.person, .text r.reviewer,
    .text (if r.approve then "accept" else "reject"), .text r.reason]

/-- Hash of the *whole ordered* private return book for this channel, including its
    empty case. Its domain includes the close and the rule for choosing a winner. -/
def digest (anchor : Head) (s : Snapshot) (channel : Channel) : Bytes :=
  sha (Cbor.encode (.array [
    .text "SafeVote/private-channel-close/test/1", .text s.definition, .text s.plan.election,
    .text s.district, .text s.style, .text (toString s.width), .text (toString anchor.size),
    .bytes anchor.root, .text s.plan.policy, .array (s.plan.precedence.map (.text ∘ channelLabel)),
    .text (channelLabel channel), .array ((rows s channel).map entry),
    .array (if channel == .provisional then s.reviews.map verdict else [])]))

structure Witness where
  channel : Channel
  publicKey : Bytes
  finalDigest : Bytes
  signature : Bytes

def Witness.valid (w : Witness) (anchor : Head) (s : Snapshot) : Prop :=
  w.finalDigest = digest anchor s w.channel ∧ Sig.Ed25519.verify w.publicKey w.finalDigest w.signature = true

instance (w : Witness) (anchor : Head) (s : Snapshot) : Decidable (w.valid anchor s) := by
  unfold Witness.valid
  infer_instance

variable {caps : Definition.Caps} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps .test pin raw} {x : Lifecycle.Input}

/-- Sources are fixed at the independently retained final checkpoints. Cross-channel
    ordering is canonical, while each custodian and the remote log retain source order. -/
structure Checked (v : Lifecycle.Checked d code x) (anchor : Head) (sources : List Witness)
    (s : Snapshot) (c : Claim) where
  remote : Remote v anchor s (rows s .remote)
  allOffices : sources.map Witness.channel = offices
  distinct : (sources.map Witness.publicKey).Nodup
  witnessed : ∀ w ∈ sources, w.valid anchor s
  ordered : channels.flatMap (rows s) = s.submissions
  selection : Selection.Verified s c

def verify (v : Lifecycle.Checked d code x) (anchor : Head) (sources : List Witness)
    (s : Snapshot) (c : Claim) : Check (Checked v anchor sources s c) := do
  let remote ← checkRemote v anchor s (rows s .remote)
  if every : sources.map Witness.channel = offices then
    if distinct : (sources.map Witness.publicKey).Nodup then
      if ordered : channels.flatMap (rows s) = s.submissions then
        if valid : ∀ w ∈ sources, w.valid anchor s then
          return ⟨remote, every, distinct, valid, ordered, ← Selection.verify s c⟩
        else throw "unwitnessed-channel"
      else throw "channel-order"
    else throw "reused-witness-key"
  else throw "missing-or-extra-channel"

/-- Every expected custodian signed the book used in the same selection that
    produced the claim. An empty or losing book has the same evidence obligation. -/
theorem Checked.coverage {v : Lifecycle.Checked d code x} {anchor : Head}
    {sources : List Witness} {s : Snapshot} {c : Claim}
    (ok : Checked v anchor sources s c) (ch : Channel) (h : ch ∈ offices) :
    (∃ w ∈ sources, w.channel = ch ∧ w.valid anchor s) ∧
      c.ids = (effective ok.selection.batch).map Return.id := by
  rw [← ok.allOffices, List.mem_map] at h
  obtain ⟨w, mem, channel⟩ := h
  exact ⟨⟨w, mem, channel, ok.witnessed w mem⟩, ok.selection.ids⟩

end SafeVote.Reconcile.ChannelInventory
