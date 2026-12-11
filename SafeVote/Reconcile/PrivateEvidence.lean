import SafeVote.Reconcile.ChannelInventory

/-! Independent private records for the synthetic reconciliation profile. Roster,
grant issuer and receipt custodian attest to their own complete final records.
Trust in their keys and the final digests is supplied separately from the claim. -/
namespace SafeVote.Reconcile.PrivateEvidence
open Format2 Selection WitnessedSelection
open Profile (Bytes sha)
open Cbor (Value)
open ChannelInventory (channelLabel)

inductive Book | roll | grants | receipts

private def number (n : Nat) : Value := .text (toString n)

private def records (s : Snapshot) : Book → List Value
  | .roll => s.plan.roll.map fun v => .array [.text v.person, .text v.district, .text v.style,
      .text (if v.active then "eligible" else "withdrawn")]
  | .grants => s.plan.grants.map fun g => .array [.text g.token, .text g.person,
      .text (channelLabel g.channel), number g.since, number g.untilTime]
  | .receipts => s.submissions.map fun a => .array [.text a.row.id, .text a.row.person,
      .text (channelLabel a.row.channel), .text a.row.token, number a.row.received]

def digest (anchor : Head) (s : Snapshot) (book : Book) : Bytes :=
  let role := match book with | .roll => "roll" | .grants => "grants" | .receipts => "receipts"
  sha (Cbor.encode (.array [.text "SafeVote/private-selection-evidence/test/1", .text role,
    .text s.definition, .text s.plan.election, .text s.district, .text s.style, number s.width,
    number anchor.size, .bytes anchor.root, .text s.plan.policy, number s.plan.opens,
    number s.plan.closes, .array (s.plan.precedence.map (.text ∘ channelLabel)),
    .array (s.plan.reviewers.map .text), .array (records s book)]))

structure Pin where
  publicKey : Bytes
  finalDigest : Bytes

structure Books (α : Type) where
  roll : α
  grants : α
  receipts : α

def Pin.valid (p : Pin) (signature : Bytes) (anchor : Head) (s : Snapshot) (book : Book) : Prop :=
  p.finalDigest = digest anchor s book ∧ Sig.Ed25519.verify p.publicKey p.finalDigest signature = true

instance (p : Pin) (signature : Bytes) (anchor : Head) (s : Snapshot) (book : Book) :
    Decidable (p.valid signature anchor s book) := by unfold Pin.valid; infer_instance

variable {caps : Definition.Caps} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps .test pin raw} {x : Lifecycle.Input}

structure Checked (v : Lifecycle.Checked d code x) (anchor : Head) (offices : List ChannelInventory.Witness)
    (pins : Books Pin) (signatures : Books Bytes) (s : Snapshot) (c : Claim) where
  separate : (pins.roll.publicKey :: pins.grants.publicKey :: pins.receipts.publicKey ::
    offices.map ChannelInventory.Witness.publicKey).Nodup
  roll : pins.roll.valid signatures.roll anchor s .roll
  grants : pins.grants.valid signatures.grants anchor s .grants
  receipts : pins.receipts.valid signatures.receipts anchor s .receipts
  inventory : ChannelInventory.Checked v anchor offices s c

def verify (v : Lifecycle.Checked d code x) (anchor : Head) (offices : List ChannelInventory.Witness)
    (pins : Books Pin) (signatures : Books Bytes) (s : Snapshot) (c : Claim) :
    Check (Checked v anchor offices pins signatures s c) := do
  if separate : (pins.roll.publicKey :: pins.grants.publicKey :: pins.receipts.publicKey ::
      offices.map ChannelInventory.Witness.publicKey).Nodup then
    if roll : pins.roll.valid signatures.roll anchor s .roll then
      if grants : pins.grants.valid signatures.grants anchor s .grants then
        if receipts : pins.receipts.valid signatures.receipts anchor s .receipts then
          return ⟨separate, roll, grants, receipts, ← ChannelInventory.verify v anchor offices s c⟩
        else throw "unwitnessed-receipts"
      else throw "unwitnessed-grants"
    else throw "unwitnessed-roll"
  else throw "reused-authority-key"

/-- Every admission, including a superseded return, belongs to the checked roll
    and grant interval at the witnessed receipt time. -/
theorem Checked.authorized {v : Lifecycle.Checked d code x} {anchor : Head} {offices pins signatures}
    {s : Snapshot} {c : Claim} (h : Checked v anchor offices pins signatures s c)
    {a : Submission} (mem : a ∈ s.submissions) :
    pins.roll.valid signatures.roll anchor s .roll ∧ pins.grants.valid signatures.grants anchor s .grants ∧
    pins.receipts.valid signatures.receipts anchor s .receipts ∧ Entitled s.plan a.row ∧ Authorized s.plan a.row := by
  have ok := h.inventory.selection
  have row : a.row ∈ ok.batch.rows := by rw [ok.rows]; exact List.mem_map_of_mem mem
  refine ⟨h.roll, h.grants, h.receipts, ?_, ?_⟩
  · rw [← ok.plan]; exact ok.batch.entitled _ row
  · rw [← ok.plan]; exact ok.batch.authorized _ row

end SafeVote.Reconcile.PrivateEvidence
