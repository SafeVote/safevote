import SafeVote.Reconcile.ChannelStatement
import SafeVote.Sig.Ed25519
import SafeVote.Profile.Checked

namespace SafeVote.Reconcile.ChannelProof
open Profile

/-- Pins obtained independently of the public proof. Custodians are ordered
    as the remote source, the four other channels, then the three authorities. -/
structure Trust where
  rotation : Nat
  rules : Bytes
  close : Bytes
  custodians : List Bytes

def sourceMessage (i : Nat) (rules close : Bytes) : Bytes :=
  "SafeVote/PRIV-05/v1/source".toUTF8 ++ word i ++ rules ++ close

private def signedAt (pins : Trust) (signatures : List Bytes) (i : Nat) : Bool :=
  match pins.custodians[i]?, signatures[i]? with
  | some key, some signature =>
    Sig.Ed25519.verify key (sourceMessage i pins.rules pins.close) signature
  | _, _ => false

def verify (pins : Trust) (signatures : List Bytes) (packet : Packet) : Except String Unit := do
  require (pins.rotation < 5 && packet.closed.catalogue.rotation == pins.rotation &&
    pins.rules.size == 32 && rulesPin packet.closed.catalogue == pins.rules) "private.rules"
  require (pins.close.size == 32 && closePin packet.closed == pins.close) "private.inventory"
  require (pins.custodians.length == 8 && signatures.length == 8 &&
    pins.custodians.all (fun key => key.size == 32) && signatures.all (fun sig => sig.size == 64) &&
    decide pins.custodians.Nodup) "private.signature"
  require ((List.range 8).all (signedAt pins signatures)) "private.signature"
  let alts ← statements packet.closed packet.totals
  require (Hidden.verifyWide (context packet.closed packet.totals) alts packet.proof) "private.proof"

/-- Every custodian authenticated both pins in its own role, and the accepted
    proof uses the statement derived from that same close and proposed totals. -/
theorem verify_ok {pins : Trust} {signatures : List Bytes} {packet : Packet}
    (ok : verify pins signatures packet = .ok ()) :
    pins.rotation < 5 ∧ packet.closed.catalogue.rotation = pins.rotation ∧
    pins.rules.size = 32 ∧ rulesPin packet.closed.catalogue = pins.rules ∧
    pins.close.size = 32 ∧ closePin packet.closed = pins.close ∧
    pins.custodians.length = 8 ∧ signatures.length = 8 ∧ pins.custodians.Nodup ∧
    (∀ key ∈ pins.custodians, key.size = 32) ∧ (∀ sig ∈ signatures, sig.size = 64) ∧
    (∀ i < 8, ∀ key sig, pins.custodians[i]? = some key → signatures[i]? = some sig →
      Sig.Ed25519.verify key (sourceMessage i pins.rules pins.close) sig = true) ∧
    ∃ alts, statements packet.closed packet.totals = .ok alts ∧
      Hidden.verifyWide (context packet.closed packet.totals) alts packet.proof = true := by
  obtain ⟨_, rules, rest⟩ := Checked.bind_ok.mp ok
  obtain ⟨_, close, rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨_, custody, rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨_, signed, rest⟩ := Checked.bind_ok.mp rest
  obtain ⟨alts, derived, proof⟩ := Checked.bind_ok.mp rest
  have hr := Checked.require_ok.mp rules
  have hc := Checked.require_ok.mp close
  have hk := Checked.require_ok.mp custody
  simp only [Bool.and_eq_true, beq_iff_eq, decide_eq_true_eq, List.all_eq_true] at hr hc hk
  obtain ⟨⟨⟨rotation, same⟩, width⟩, rulesEq⟩ := hr
  obtain ⟨⟨⟨⟨keys, sigs⟩, keyWidths⟩, sigWidths⟩, distinct⟩ := hk
  refine ⟨rotation, same, width, rulesEq, hc.1, hc.2, keys, sigs, distinct, keyWidths, sigWidths,
    ?_, alts, derived, Checked.require_ok.mp proof⟩
  intro i hi key sig atKey atSig
  have accepted := List.all_eq_true.mp (Checked.require_ok.mp signed) i (List.mem_range.mpr hi)
  simpa only [signedAt, atKey, atSig] using accepted

end SafeVote.Reconcile.ChannelProof
