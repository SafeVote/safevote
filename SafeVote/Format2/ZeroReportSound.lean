import SafeVote.Format2.ZeroReport
import SafeVote.Format2.LockedLog

/-! # What a checked zero report covers

The size counts the supplied entries before the boundary. Appending rows
preserves that prefix and makes no claim about the new rows. A second
history matching only the size and root requires a separate collision case. -/
namespace SafeVote.Format2.ZeroReport
open Profile

variable {a : Authorities.Block} {version : UInt64} {code : Digest}
    {prior : List Bytes} {entry : LogEntry} {raw : Bytes}

/-- The canonical body and public size refer to the same prefix signed by
    the canvass quorum. Recompute the signed input directly from the rows,
    with no truncation when converting their count to a wire integer. -/
theorem Checked.signed_prefix (c : Checked a version code prior entry raw) :
    let msg := "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
      [.bytes code.val, .text "zero-report", .uint version,
       .array [.uint prior.length.toUInt64, .bytes (Log.mth prior)]])
    entry.critical = false ∧ entry.rowType.val = "zero-report" ∧ entry.version = version ∧
    prior.length < 2^64 ∧ raw = codec.encode c.body ∧ entry.bodyDigest.val = sha raw ∧
    entry.publicFields = [.uint prior.length.toUInt64] ∧ entry.id.val = sha msg ∧
    a.canvassThreshold.toNat ≤ c.body.signatures.length ∧
    (c.body.signatures.map Prod.fst).Pairwise (· < ·) ∧
    ∀ s ∈ c.body.signatures, ∃ signer, a.canvass[s.1.toNat]? = some signer ∧
      signatureOK signer.key.pub msg s.2 = true := by
  obtain ⟨critical, kind, schema, body, digest, id, projection⟩ := bind_ok c.bound
  have size : prior.length.toUInt64 = c.body.size := by
    rw [← c.position]
    exact UInt64.ofNat_toNat
  dsimp only
  rw [size, ← c.rooted]
  exact ⟨critical, kind, schema, c.position ▸ c.body.size.toNat_lt, body, digest, projection, id,
    c.enough, c.distinct, c.verified⟩

/-- Every covered position has a canonical, successfully decoded entry.
    This excludes malformed rows as well as ballot headers. -/
theorem Checked.covered (c : Checked a version code prior entry raw) (suffix : List Bytes)
    {i : Nat} (hi : i < c.body.size.toNat) :
    ∃ e : LogEntry, (prior ++ suffix)[i]? = some (LogEntry.codec.encode e) ∧
      LogEntry.decode ⟨16, Log.maxEntryBytes⟩ (LogEntry.codec.encode e) = .ok e ∧
      e.rowType.val ≠ "ballot-header" := by
  rw [c.position] at hi
  obtain ⟨e, read, other⟩ := c.clear _ (List.getElem_mem hi)
  have encoded := (LogEntry.decode_ok read).1
  refine ⟨e, ?_, ?_, other⟩
  · rw [List.getElem?_append_left hi, List.getElem?_eq_getElem hi, encoded]
  · rw [← encoded]
    exact read

/-- The same ballot projection used by admission is empty on exactly the
    reported prefix, even when the rest of the log contains ballots. -/
theorem Checked.appended (c : Checked a version code prior entry raw) (suffix : List Bytes) :
    let covered := (prior ++ suffix).take c.body.size.toNat
    covered = prior ∧ covered.length = c.body.size.toNat ∧
      Log.mth covered = c.body.root.val ∧ LockedLog.publicHeaders covered = [] := by
  dsimp only
  rw [c.position, List.take_left]
  refine ⟨rfl, rfl, c.rooted.symm, List.filterMap_eq_nil_iff.mpr ?_⟩
  intro row mem
  obtain ⟨e, read, other⟩ := c.clear row mem
  simp [read, other]

/-- After an append, every projected ballot comes from the suffix, in order. -/
theorem Checked.headers_from_suffix (c : Checked a version code prior entry raw)
    (suffix : List Bytes) :
    LockedLog.publicHeaders (prior ++ suffix) = LockedLog.publicHeaders suffix := by
  have empty := (c.appended suffix).2.2.2
  rw [(c.appended suffix).1] at empty
  unfold LockedLog.publicHeaders at *
  rw [List.filterMap_append, empty, List.nil_append]

/-- Comparing a separate log by size and root alone gives exact prefix
    equality or a SHA-256 collision on actual inputs from the two trees. -/
theorem Checked.matching_root (c : Checked a version code prior entry raw) (rows : List Bytes)
    (enough : c.body.size.toNat ≤ rows.length)
    (root : Log.mth (rows.take c.body.size.toNat) = c.body.root.val) :
    rows.take c.body.size.toNat = prior ∨
      Log.CollideIn (Log.mthInputs (rows.take c.body.size.toNat)) (Log.mthInputs prior) :=
  Log.mth_injective ((List.length_take_of_le enough).trans c.position) (root.trans c.rooted)

end SafeVote.Format2.ZeroReport
