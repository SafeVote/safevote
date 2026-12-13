import SafeVote.Format2.CountRow

/-! Structural codec of both v1 count-row layouts (§10). The open count producer
and signature verifier share the unsigned field encoding. The open tally
reader authenticates the signatures and compares totals to the opened ballots. -/
namespace SafeVote.Format2.CountPath
open Cbor Profile CountRow

structure OpenBody where
  contestId : Token
  totals : Items UInt64 1
  writeIns : Items (Text maxBytes × UInt64) 0
  certificate : Option Field
  prints : Items (Token × Field) 0
  signers : Items (UInt64 × Field) 1

inductive Body where
  | sum (body : CountRow.Body)
  | opened (body : OpenBody)

private def writes : Codec (Items (Text maxBytes × UInt64) 0) :=
  .list (pair (.text maxBytes) .uint64) 0 maxBytes

private def variants := Choices.or
  (.one "sum" (.field (.list groupCodec 0 maxBytes) (.field fingerprintsCodec (.field signaturesCodec .nil))))
  (.one "open" (.field (.list .uint64 1 maxBytes) (.field writes (.field (.option field)
    (.field fingerprintsCodec (.field signaturesCodec .nil))))))

def codec : Codec Body :=
  (Codec.record (.field .token (.choice variants))).iso
    (fun | (id, .inl (rows, prints, sigs, ())) => .sum ⟨id, rows, prints, sigs⟩
         | (id, .inr (ts, ws, cert, prints, sigs, ())) => .opened ⟨id, ts, ws, cert, prints, sigs⟩)
    (fun | .sum b => (b.contestId, .inl (b.rows, b.prints, b.signers, ()))
         | .opened b => (b.contestId, .inr (b.totals, b.writeIns, b.certificate, b.prints, b.signers, ())))
    (by intro b; cases b <;> rfl)
    (by rintro ⟨id, tail⟩; cases tail <;> rfl)

/-- Every pre-existing signed sum body encodes identically. -/
theorem sum_fields (b : CountRow.Body) : codec.enc (.sum b) = CountRow.codec.enc b := rfl

/-- Both tagged layouts read back exactly their canonical bytes under the reader limits. -/
theorem read_iff {limits : Limits} (small : limits.size < 2^64) {raw : Bytes} {b : Body} :
    codec.decode limits raw = .ok b ↔ raw = codec.encode b ∧
      (codec.enc b).depth ≤ limits.depth ∧ raw.size ≤ limits.size := by
  constructor
  · intro ok
    refine ⟨codec.encode_of_decode ok, ?_⟩
    unfold Codec.decode at ok
    split at ok
    · cases ok
    next v decoded =>
      rw [← codec.enc_dec v b ok] at decoded
      exact (Cbor.decode_ok decoded).2
  · rintro ⟨rfl, depth, size⟩
    exact codec.decode_encode small b depth size

def publicFields : Body → List Value
  | .sum b => CountRow.publicFields b
  | .opened b => [.text b.contestId.val, .text "open"]

/-- The open count fields approved by the canvass signers (§10.2). -/
def openFields (id : Token) (totals : Items UInt64 1) (writeIns : Items (Text maxBytes × UInt64) 0)
    (certificate : Option Field) (prints : Items (Token × Field) 0) : List Value :=
  [.text id.val, .text "open"] ++ [.array (totals.val.map Value.uint), writes.enc writeIns,
    (Codec.option field).enc certificate, fingerprintsCodec.enc prints]

def statement : Body → List Value
  | .sum b => CountRow.statement b
  | .opened b => openFields b.contestId b.totals b.writeIns b.certificate b.prints

def signingInput (version : UInt64) (code : Digest) (body : Body) : Bytes :=
  CountRow.statementInput version code (statement body)

def signatureField : Body → Value
  | .sum b => signaturesCodec.enc b.signers
  | .opened b => signaturesCodec.enc b.signers

/-- The projection is the path on the wire. The row-id input drops precisely
    the signature field; the body digest covers it. -/
theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [signatureField b]) ∧
    (statement b).take 2 = publicFields b := by cases b <;> exact ⟨rfl, rfl⟩

theorem paths_disjoint (s : CountRow.Body) (o : OpenBody)
    (small : (codec.encode (.sum s)).size < 2^64) :
    codec.encode (.sum s) ≠ codec.encode (.opened o) := by
  intro equal
  cases codec.encode_injective small equal

/-- The tagged reader recovers every body accepted by the existing signed
    sum-row verifier under the verifier's own depth and size limits. -/
theorem read_checked_sum {a : Authorities.Block} {v : UInt64} {code : Digest}
    {entry : LogEntry} {raw : Bytes} (s : CountRow.Checked a v code entry raw) :
    codec.decode ⟨16, maxBytes⟩ raw = .ok (.sum s.body) ∧
    entry.publicFields = publicFields (.sum s.body) ∧
    entry.bodyDigest.val = sha raw ∧ entry.id.val = sha (signingInput v code (.sum s.body)) := by
  have facts := CountRow.bind_ok s.bound
  refine ⟨?_, facts.2.2.2.2.2.2, facts.2.2.2.2.1, facts.2.2.2.2.2.1⟩
  have bound := s.bound
  unfold CountRow.bind at bound
  iterate 5 (split at bound; · cases bound)
  split at bound
  · cases bound
  next body decoded =>
    unfold Codec.decode at decoded ⊢
    split at decoded
    · cases decoded
    next val rawValue =>
      have same : val = CountRow.codec.enc s.body := by
        rw [← CountRow.codec.enc_dec _ _ decoded]
        split at bound
        · cases bound
        split at bound
        · cases bound; rfl
        · cases bound
      rw [same, ← sum_fields]
      exact codec.dec_enc _

end SafeVote.Format2.CountPath
