import SafeVote.Format2.Definition

/-! Bind the private channel precedence to its canonical declaration in the public definition. -/
namespace SafeVote.Format2.Definition
open Profile Cbor

private theorem policy_channel_order {caps stop settings allowPlatform p order}
    (ok : policy caps stop settings allowPlatform (.testChannels order) = .ok p) :
    ∃ fields declared, settings = .array fields ∧ fields[1]? = some declared ∧
      Cbor.encode declared = Cbor.encode (channelOrder order) ∧ Reconcile.completeOrder order = true := by
  unfold policy at ok
  split at ok
  · obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, accepted, _⟩ := Profile.Checked.bind_ok.mp ok
    have valid := Profile.Checked.require_ok.mp (by simpa only [checkOrder] using accepted)
    simp only [Bool.and_eq_true, beq_iff_eq] at valid
    exact ⟨_, _, rfl, rfl, valid.2, valid.1⟩
  · cases ok

/-- The independently supplied channel order appears at its exact wire position
    in the pinned definition, and passes the shared completeness check. -/
theorem Checked.channel_order {caps : Caps} {order : List Reconcile.Channel} {pin : Digest} {raw : Bytes}
    (d : Checked caps (.testChannels order) pin raw) :
    ∃ fields settings declared, d.value = .array fields ∧ raw = Cbor.encode (.array fields) ∧
      fields[11]? = some (.array settings) ∧ settings[1]? = some declared ∧
      Cbor.encode declared = Cbor.encode (channelOrder order) ∧ Reconcile.completeOrder order = true := by
  have ok := d.parsed
  generalize source : d.value = value at ok
  unfold parse at ok
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, accepted, _⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨settings, declared, located, atOrder, same, complete⟩ := policy_channel_order accepted
    exact ⟨_, settings, declared, rfl, d.canonical.trans (congrArg Cbor.encode source),
      congrArg some located, atOrder, same, complete⟩
  · cases ok

end SafeVote.Format2.Definition
