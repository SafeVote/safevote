import SafeVote.Cbor.SizeBounds
import SafeVote.Format2.CompleteDraft

/-! Size bounds on the three non-contest fields of a completed SVB1 packet. -/

namespace SafeVote.Format2.CompleteDraft
open Cbor Profile

/-- The log entry carries four 32-byte fields and two counters in addition
    to its type, version and criticality. Each CBOR head takes at most nine bytes. -/
private theorem entry_bound (e : LogEntry) (h : BallotHeader)
    (same : e.publicFields = h.publicFields) :
    (LogEntry.codec.encode e).size ≤ 291 := by
  change (encode (.array [.text e.rowType.val, .uint e.version,
    .uint (if e.critical then 1 else 0), .bytes e.id.val, .bytes e.bodyDigest.val,
    .array e.publicFields])).size ≤ _
  rw [same]
  simp only [BallotHeader.publicFields, encode_array, List.length_cons, List.length_nil,
    Nat.reduceAdd, encodeAll_cons, encodeAll_nil, encode_bytes, encode_uint,
    ByteArray.size_append, ByteArray.size_empty, e.id.property, e.bodyDigest.property,
    h.handle.property, h.credentialId.property]
  have := token_bound e.rowType
  have := head_bound 4 6
  have := head_bound 4 4
  have := head_bound 2 32
  have := head_bound 0 e.version.toNat
  have := head_bound 0 (if e.critical then (1 : UInt64) else 0).toNat
  have := head_bound 0 h.state.toNat
  have := head_bound 0 h.revision.toNat
  omega

private theorem credential_bound (c : Credential) :
    (Credential.codec.encode c).size ≤ 2149 := by
  rw [Codec.encode, Credential.fields]
  simp only [encode_array, List.length_cons, List.length_nil, Nat.reduceAdd,
    encodeAll_cons, encodeAll_nil, encode_bytes, ByteArray.size_append, ByteArray.size_empty,
    c.pub.property]
  exact Nat.add_le_add (head_bound 4 3) (Nat.add_le_add (token_bound c.ctype)
    (Nat.add_le_add (Nat.add_le_add (head_bound 2 2049) (Nat.le_refl 2049)) (head_bound 4 0)))

/-- The actual current credential fits its family's wire limit. A platform
    credential commits to its RP and uncompressed key in at most 256 bytes. -/
theorem credential_size {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credentialBody : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody) :
    0 < credentialBody.size ∧ credentialBody.size ≤
      (match a.credential with | .hybrid _ => 2149 | .platform _ => 256) := by
  have authorized := a.authority
  cases family : a.credential with
  | hybrid key =>
    rw [family] at authorized
    rw [(Credential.read_ok authorized).2.1]
    exact ⟨size_encode_pos _, credential_bound key⟩
  | platform key =>
    rw [family] at authorized
    have read := authorized.2.2.2.2
    have canonical := (WebAuthnPreview.readKey_canonical read).1
    unfold WebAuthnPreview.readKey at read
    obtain ⟨_, size, _⟩ := Checked.bind_ok.mp read
    exact ⟨canonical ▸ size_encode_pos _, of_decide_eq_true (Checked.require_ok.mp size)⟩

/-- Authorization fixes the credential bytes. Attaching a signature checks
    the final encoded header, and its public fields fix the log entry shape. -/
theorem Candidate.field_sizes {pin code handle : Digest} {x : AdmissionWire.Input}
    {v : AdmissionReport.Checked .test pin code x false} {credentialBody signature : Bytes}
    (a : AuthenticatedDraft.Authorized v handle credentialBody)
    {d : DraftBallot.Reviewed a.snapshot Audit.work}
    (p : Candidate v.final (AuthenticatedDraft.current v) v.timeline.view.ids
      d credentialBody signature) :
    (0 < (LogEntry.codec.encode p.entry).size ∧
      (LogEntry.codec.encode p.entry).size ≤ 291) ∧
    (0 < p.body.header.size ∧ p.body.header.size ≤ headerLimit) ∧
    (0 < p.body.credential.size ∧ p.body.credential.size ≤ 2149) := by
  refine ⟨⟨size_encode_pos _, entry_bound p.entry p.header rfl⟩,
    ⟨size_encode_pos _, (DraftBallot.withSignature_ok p.attached).1⟩, ?_⟩
  rw [p.bound.2.1]
  obtain ⟨pos, bound⟩ := credential_size a
  refine ⟨pos, Nat.le_trans bound ?_⟩
  cases a.credential with
  | hybrid => exact Nat.le_refl 2149
  | platform => exact (by decide : 256 ≤ 2149)

end SafeVote.Format2.CompleteDraft
