import SafeVote.Reconcile.PrivateEvidence

/-! Private labels for the eight source presentations in the five-channel worked
election. The loader supplies SHA-256 of the exact signed remote record it read.
The public proof packet does not need these presentations or their labels. -/
namespace SafeVote.Reconcile.ChannelProof
open Profile Format2
open Cbor (Value)
open PrivateEvidence (Book Books Pin)
open WitnessedSelection (Head)
open Selection (Snapshot)

private def number (n : Nat) : Value := .text (toString n)

private def metadata (anchor : Head) (s : Snapshot) : Value :=
  .array [.text s.definition, .text s.plan.election, number anchor.size, .bytes anchor.root,
    .text s.district, .text s.style, number s.width, .text s.plan.policy, number s.plan.opens,
    number s.plan.closes, .array (s.plan.precedence.map (.text ∘ Channel.label)),
    .array (s.plan.reviewers.map .text)]

private def bookField (books : Books α) : Book → α
  | .roll => books.roll
  | .grants => books.grants
  | .receipts => books.receipts

private def bookRole : Book → String
  | .roll => "roll"
  | .grants => "grants"
  | .receipts => "receipts"

private def label (context : Value) (role : String) (source : List Value) : Bytes :=
  sha (Cbor.encode (.array [.text "SafeVote/PRIV-05/source/v1",context,.text role,.array source]))

private def labels (recordDigest : Bytes) (anchor : Head) (s : Snapshot)
    (offices : List ChannelInventory.Witness) (pins : Books Pin) (signatures : Books Bytes)
    (officeDigest : ChannelInventory.Witness → Bytes) (bookDigest : Book → Bytes) : List Bytes :=
  let context := metadata anchor s
  let remote := label context "remote" [.bytes recordDigest]
  let channelsClosed := offices.map fun w => label context "channel"
    [number (channels.idxOf w.channel), .text w.channel.label, .bytes w.publicKey,
      .bytes (officeDigest w), .bytes w.signature]
  let booksClosed := [Book.roll, .grants, .receipts].map fun b => label context (bookRole b)
    [.bytes (bookField pins b).publicKey,.bytes (bookDigest b),.bytes (bookField signatures b)]
  remote :: (channelsClosed ++ booksClosed)

/-- Labels of the source presentations, with exactly the final digests they supply. -/
def sourceLabels (recordDigest : Bytes) (anchor : Head) (s : Snapshot)
    (offices : List ChannelInventory.Witness) (pins : Books Pin) (signatures : Books Bytes) :
    List Bytes :=
  labels recordDigest anchor s offices pins signatures (·.finalDigest) (fun b => (bookField pins b).finalDigest)

variable {caps : Definition.Caps} {pin code : Digest} {raw : Bytes}
  {d : Definition.Checked caps .test pin raw} {x : Lifecycle.Input} {v : Lifecycle.Checked d code x}
  {claim : Selection.Claim}

/-- Compile the reference labels only after checking the remote history, office
closes, private books and selection. Each office and book digest is recomputed
from the private contents used for that selection. -/
def validatedLabels (recordDigest : Bytes) (anchor : Head) (s : Snapshot)
    (offices : List ChannelInventory.Witness) (pins : Books Pin) (signatures : Books Bytes)
    (_evidence : PrivateEvidence.Checked v anchor offices pins signatures s claim) : List Bytes :=
  labels recordDigest anchor s offices pins signatures (fun w => ChannelInventory.digest anchor s w.channel)
    (PrivateEvidence.digest anchor s)

theorem source_digests {anchor s offices pins signatures}
    (ev : PrivateEvidence.Checked v anchor offices pins signatures s claim) :
    (∀ w ∈ offices, ChannelInventory.digest anchor s w.channel = w.finalDigest) ∧
    PrivateEvidence.digest anchor s .roll = pins.roll.finalDigest ∧
    PrivateEvidence.digest anchor s .grants = pins.grants.finalDigest ∧
    PrivateEvidence.digest anchor s .receipts = pins.receipts.finalDigest :=
  ⟨fun w hw => (ev.inventory.witnessed w hw).1.symm, ev.roll.1.symm,
    ev.grants.1.symm, ev.receipts.1.symm⟩

theorem validatedLabels_eq (recordDigest : Bytes) {anchor s offices pins signatures}
    (ev : PrivateEvidence.Checked v anchor offices pins signatures s claim) :
    validatedLabels recordDigest anchor s offices pins signatures ev =
      sourceLabels recordDigest anchor s offices pins signatures := by
  obtain ⟨signed,roll,grants,receipts⟩ := source_digests ev
  have book : PrivateEvidence.digest anchor s = fun b => (bookField pins b).finalDigest := by
    funext b
    cases b
    · exact roll
    · exact grants
    · exact receipts
  unfold validatedLabels sourceLabels
  rw [book]
  unfold labels
  apply congrArg (List.cons _)
  apply congrArg (· ++ _)
  apply List.map_congr_left
  intro w hw
  simp only [signed w hw]

theorem validatedLabels_shape (recordDigest : Bytes) {anchor s offices pins signatures}
    (ev : PrivateEvidence.Checked v anchor offices pins signatures s claim) :
    let all := validatedLabels recordDigest anchor s offices pins signatures ev
    all.length = 8 ∧ ∀ b ∈ all, b.size = 32 := by
  have count := congrArg List.length ev.inventory.allOffices
  simp [ChannelInventory.offices] at count
  constructor
  · simp [validatedLabels,labels,count]
  · intro b hb
    simp only [validatedLabels,labels,List.mem_cons,List.mem_append,List.mem_map] at hb
    rcases hb with rfl | ⟨w,_,rfl⟩ | ⟨book,_,rfl⟩ <;> exact Log.sha_size _

end SafeVote.Reconcile.ChannelProof
