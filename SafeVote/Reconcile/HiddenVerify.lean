import SafeVote.Reconcile.HiddenStatement
import SafeVote.Sig.Ed25519
import SafeVote.Profile.Checked

/-! Public verification of the worked private-reconciliation election.
The caller supplies the inventory digest and both signing keys independently. -/
namespace SafeVote.Reconcile.Hidden
open Profile

structure Trust where
  election : Bytes
  registryKey : Nat
  tallyKey : Nat
  registrar : Bytes
  witness : Bytes
  digest : Bytes

structure Signatures where
  registrar : Bytes
  witness : Bytes

def registrarMessage (digest : Bytes) : Bytes :=
  "SafeVote/PRIV-04/v1/registrar".toUTF8 ++ digest

def witnessMessage (digest : Bytes) : Bytes :=
  "SafeVote/PRIV-04/v1/witness".toUTF8 ++ digest

def verify (pins : Trust) (signatures : Signatures) (packet : Packet) : Except String Unit := do
  require (pins.election.size == 32 && pins.digest.size == 32 &&
    packet.inventory.election == pins.election && packet.inventory.registryKey == pins.registryKey &&
    packet.inventory.tallyKey == pins.tallyKey && inventoryDigest packet.inventory == pins.digest)
    "private.inventory"
  require (pins.registrar.size == 32 && pins.witness.size == 32 && pins.registrar != pins.witness &&
    signatures.registrar.size == 64 && signatures.witness.size == 64) "private.signature"
  require (Sig.Ed25519.verify pins.registrar (registrarMessage pins.digest) signatures.registrar &&
    Sig.Ed25519.verify pins.witness (witnessMessage pins.digest) signatures.witness) "private.signature"
  let alts ← statements packet.inventory packet.total
  require (verifyOr (proofContext packet.inventory packet.total) alts packet.proof) "private.proof"

/-- The two role signatures authenticate the independently pinned inventory.
The accepted proof uses exactly the alternatives derived from that inventory
and the reported total. -/
theorem verify_ok {pins : Trust} {signatures : Signatures} {packet : Packet}
    (ok : verify pins signatures packet = .ok ()) :
    pins.election.size = 32 ∧ pins.digest.size = 32 ∧
    packet.inventory.election = pins.election ∧ packet.inventory.registryKey = pins.registryKey ∧
    packet.inventory.tallyKey = pins.tallyKey ∧ inventoryDigest packet.inventory = pins.digest ∧
    pins.registrar.size = 32 ∧ pins.witness.size = 32 ∧ pins.registrar ≠ pins.witness ∧
    signatures.registrar.size = 64 ∧ signatures.witness.size = 64 ∧
    Sig.Ed25519.verify pins.registrar (registrarMessage pins.digest) signatures.registrar = true ∧
    Sig.Ed25519.verify pins.witness (witnessMessage pins.digest) signatures.witness = true ∧
    ∃ alts, statements packet.inventory packet.total = .ok alts ∧
      verifyOr (proofContext packet.inventory packet.total) alts packet.proof = true := by
  obtain ⟨_,inventory,rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨_,widths,rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨_,signed,rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨alts,derived,proof⟩ := Checked.bind_ok.mp rest
  have hi := Checked.require_ok.mp inventory
  have hw := Checked.require_ok.mp widths
  have hs := Checked.require_ok.mp signed
  simp only [Bool.and_eq_true, beq_iff_eq, bne_iff_ne] at hi hw hs
  obtain ⟨⟨⟨⟨⟨he,hd⟩,heq⟩,hr⟩,ht⟩,digest⟩ := hi
  obtain ⟨⟨⟨⟨rk,wk⟩,separate⟩,rs⟩,ws⟩ := hw
  exact ⟨he,hd,heq,hr,ht,digest,rk,wk,separate,rs,ws,hs.1,hs.2,alts,derived,
    Checked.require_ok.mp proof⟩

end SafeVote.Reconcile.Hidden
