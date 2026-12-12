import SafeVote.Format2.RollHistory
import SafeVote.Cbor.Nodes

/-! # Signed credential replacements (§§2.4, 5.2 and 5.4)

The caller supplies the issuer and reviewer row keys from the authenticated
definition, and the actual log positions. The signatures cover the statement,
not the position or the signature pair. Roll.replay checks succession, order,
effect policy and credential authorization. A complete log is still required
to establish that no amendment was omitted. -/

namespace SafeVote.Format2.RollAmendment
open Cbor Profile

structure Keys where
  issuer : Bytes
  reviewer : Bytes

structure Evidence where
  position : UInt64
  entry : LogEntry
  body : Bytes
  newBody : Bytes

inductive Reason where
  | lost
  | stolen
  | deviceChange
  | reissue
  | other
  deriving DecidableEq

abbrev Signature := { b : Bytes // b.size ≤ headerLimit }

structure Body where
  handle : Digest
  oldId : Digest
  newId : Digest
  effect : Roll.Effect
  reason : Reason
  issuerSig : Signature
  reviewerSig : Signature

def effectName : Roll.Effect → String
  | .voidEarlier => "void-earlier"
  | .keepEarlier => "keep-earlier"

def reasonName : Reason → String
  | .lost => "lost"
  | .stolen => "stolen"
  | .deviceChange => "device-change"
  | .reissue => "reissue"
  | .other => "other"

private def effectCodec : Codec Roll.Effect :=
  .enumeration [.voidEarlier, .keepEarlier] effectName

private def reasonCodec : Codec Reason :=
  .enumeration [.lost, .stolen, .deviceChange, .reissue, .other] reasonName

private def pair : Codec (Signature × Signature × Unit) :=
  .record (.field (.bytesUpTo headerLimit) (.field (.bytesUpTo headerLimit) .nil))

def codec : Codec Body :=
  (Codec.record (.field (.bytes 32) (.field (.bytes 32) (.field (.bytes 32)
    (.field effectCodec (.field reasonCodec (.field pair .nil))))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1, t.2.2.2.2.1,
      t.2.2.2.2.2.1.1, t.2.2.2.2.2.1.2.1⟩)
    (fun b => (b.handle, b.oldId, b.newId, b.effect, b.reason, (b.issuerSig, b.reviewerSig, ()), ()))

def statement (b : Body) : List Value :=
  [.bytes b.handle.val, .bytes b.oldId.val, .bytes b.newId.val,
    .text (effectName b.effect), .text (reasonName b.reason)]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array [.bytes b.issuerSig.val, .bytes b.reviewerSig.val]]) :=
  rfl

def signingInput (version : UInt64) (election : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes election.val, .text "roll-amend", .uint version, .array (statement b)])

def publicFields (b : Body) : List Value :=
  [.bytes b.handle.val, .bytes b.newId.val, .text (effectName b.effect)]

private def projection (b : Body) : List Value → Bool
  | [.bytes h, .bytes n, .text effect] =>
    h == b.handle.val && n == b.newId.val && effect == effectName b.effect
  | _ => false

private theorem projection_ok {b : Body} {fields : List Value} (ok : projection b fields = true) :
    fields = publicFields b := by
  unfold projection at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1.1, ok.1.2, ok.2]
    rfl
  · cases ok

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Construct the canonical entry from a bounded signed body. This does
    not verify either signature or the credential. Pass it through verify. -/
def entryFor (version : UInt64) (election : Digest) (raw : Bytes) : Check LogEntry := do
  require (raw.size ≤ headerLimit) "row.oversize"
  require (Cbor.withinNodes raw 9 1 0) "limits.exceeded"
  let b ← (codec.decode ⟨16, headerLimit⟩ raw).mapError refusal
  let digest (m : Bytes) : Digest := ⟨sha m, Log.sha_size _⟩
  return ⟨.of "roll-amend", version, true, digest (signingInput version election b),
    digest raw, publicFields b⟩

/-- Bind all entry fields and the canonical body before doing signature work. -/
def bind (version : UInt64) (election : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "roll-amend" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !Cbor.withinNodes raw 9 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version election b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {election : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version election entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "roll-amend" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version election b) ∧ entry.publicFields = publicFields b := by
  unfold bind at ok
  split at ok
  · cases ok
  rename_i critical
  split at ok
  · cases ok
  rename_i kind
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i digest
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i body decoded
  split at ok
  · cases ok
  rename_i id
  split at ok
  · rename_i projected
    cases ok
    simp at critical kind digest id
    exact ⟨critical, kind.1, kind.2, codec.encode_of_decode decoded, digest, id,
      projection_ok projected⟩
  · cases ok

def context : Bytes := "sv2/mldsa65-p384/roll-amend".toUTF8
abbrev algorithm := Sig.Composite.MLDSA65_ECDSA_P384_SHA512

def signatureOK (key message signature : Bytes) : Bool :=
  Sig.verify (.composite algorithm) key message signature context

/-- Neither official may share even one component with the other. -/
def Keys.separate (keys : Keys) : Bool :=
  keys.issuer.size == 2049 && keys.reviewer.size == 2049 &&
    Credential.separate keys.issuer keys.reviewer

structure Checked (version : UInt64) (election : Digest) (keys : Keys) (e : Evidence) where
  body : Body
  bound : bind version election e.entry e.body = .ok body
  separate : keys.separate = true
  pinned : sha e.newBody = body.newId.val
  issuer : signatureOK keys.issuer (signingInput version election body) body.issuerSig.val = true
  reviewer : signatureOK keys.reviewer (signingInput version election body) body.reviewerSig.val = true

def verify (version : UInt64) (election : Digest) (keys : Keys) (e : Evidence) :
    Check (Checked version election keys e) := do
  match bound : bind version election e.entry e.body with
  | .error code => throw code
  | .ok b =>
    if separate : keys.separate = true then
      require (e.newBody.size ≤ headerLimit) "row.oversize"
      if pinned : sha e.newBody = b.newId.val then
        let msg := signingInput version election b
        if issuer : signatureOK keys.issuer msg b.issuerSig.val = true then
          if reviewer : signatureOK keys.reviewer msg b.reviewerSig.val = true then
            return ⟨b, bound, separate, pinned, issuer, reviewer⟩
          else throw "amend.signature"
        else throw "amend.signature"
      else throw "amend.credential"
    else throw "definition.invalid"

variable {version : UInt64} {election : Digest} {keys : Keys} {e : Evidence}

def Checked.change (c : Checked version election keys e) : Roll.Change :=
  ⟨e.position, c.body.handle, c.body.oldId, c.body.newId, e.newBody, c.body.effect,
    decide (c.body.reason = .deviceChange)⟩

theorem Checked.distinct (c : Checked version election keys e) :
    Credential.mlKey keys.issuer ≠ Credential.mlKey keys.reviewer ∧
    Credential.ecKey keys.issuer ≠ Credential.ecKey keys.reviewer := by
  have separate := c.separate
  simp only [Keys.separate, Credential.separate, Bool.and_eq_true, bne_iff_ne] at separate
  exact ⟨separate.2.1.2, separate.2.2⟩

/-- Both complete hybrid checks are on the row id's exact preimage. -/
theorem Checked.signatures (c : Checked version election keys e) :
    let msg := signingInput version election c.body
    e.entry.id.val = sha msg ∧
    Sig.Composite.VerifyFixed algorithm [] keys.issuer msg c.body.issuerSig.val context = true ∧
    Sig.Composite.VerifyFixed algorithm [] keys.reviewer msg c.body.reviewerSig.val context = true :=
  ⟨(bind_ok c.bound).2.2.2.2.2.1, c.issuer, c.reviewer⟩

/-- Each output comes from the corresponding evidence, in input order. -/
inductive Authenticated (version : UInt64) (election : Digest) (keys : Keys) :
    List Evidence → List Roll.Change → Prop where
  | nil : Authenticated version election keys [] []
  | cons {e : Evidence} {es : List Evidence} {cs : List Roll.Change}
      (checked : Checked version election keys e)
      (tail : Authenticated version election keys es cs) :
      Authenticated version election keys (e :: es) (checked.change :: cs)

theorem Authenticated.positions {es : List Evidence} {cs : List Roll.Change}
    (ok : Authenticated version election keys es cs) :
    cs.map Roll.Change.position = es.map Evidence.position := by
  induction ok with
  | nil => rfl
  | cons _ _ ih => rw [List.map_cons, List.map_cons, ih]; rfl

private def walk (version : UInt64) (election : Digest) (keys : Keys) (all : List Evidence)
    (acc : List Roll.Change) (rest : List Evidence)
    (extend : ∀ tail, Authenticated version election keys rest tail →
      Authenticated version election keys all (acc.reverse ++ tail)) :
    Check { cs : List Roll.Change // Authenticated version election keys all cs } :=
  match rest with
  | [] => .ok ⟨acc.reverse, by simpa only [List.append_nil] using extend [] .nil⟩
  | e :: es =>
    match verify version election keys e with
    | .error code => .error code
    | .ok checked =>
      walk version election keys all (checked.change :: acc) es fun cs tail => by
        rw [List.reverse_cons, List.append_assoc, List.singleton_append]
        exact extend _ (.cons checked tail)

def verifyAll (version : UInt64) (election : Digest) (keys : Keys) (es : List Evidence) :
    Check { cs : List Roll.Change // Authenticated version election keys es cs } :=
  walk version election keys es [] es fun _ h => h

/-- Extend the authenticated list by the exact amendment verified for
    this position. The old co-signatures are checked once in the prefix. -/
private theorem walk_append {all rest : List Evidence} {acc cs : List Roll.Change}
    {c : Checked version election keys e}
    (valid : verify version election keys e = .ok c)
    {signed : Authenticated version election keys all cs}
    {ext : ∀ tail, Authenticated version election keys rest tail →
      Authenticated version election keys all (acc.reverse ++ tail)}
    (ok : walk version election keys all acc rest ext = .ok ⟨cs, signed⟩)
    (more : ∀ tail, Authenticated version election keys (rest ++ [e]) tail →
      Authenticated version election keys (all ++ [e]) (acc.reverse ++ tail)) :
    ∃ h, walk version election keys (all ++ [e]) acc (rest ++ [e]) more =
      .ok ⟨cs ++ [c.change], h⟩ := by
  induction rest generalizing acc with
  | nil =>
    rw [walk] at ok
    cases ok
    simp only [List.nil_append, walk, valid, List.reverse_cons]
    exact ⟨more _ (.cons c .nil), trivial⟩
  | cons head rest ih =>
    rw [walk] at ok
    split at ok
    · cases ok
    rename_i prev previous
    simp only [List.cons_append, walk, previous]
    exact ih ok _

theorem verifyAll_append {es : List Evidence} {cs : List Roll.Change}
    {signed : Authenticated version election keys es cs} {c : Checked version election keys e}
    (prior : verifyAll version election keys es = .ok ⟨cs, signed⟩)
    (valid : verify version election keys e = .ok c) :
    ∃ h, verifyAll version election keys (es ++ [e]) = .ok ⟨cs ++ [c.change], h⟩ :=
  walk_append (acc := []) (rest := es) (ext := fun _ h => h) valid prior (fun _ h => h)

end SafeVote.Format2.RollAmendment
