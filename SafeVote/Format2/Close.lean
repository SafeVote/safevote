import SafeVote.Format2.Authorities

/-! # Signed voting and canvass closes (§§2.4–5, 5.2, 8.1)

The caller authenticates the definition and supplies the exact preceding
log entries. This check binds the close to those entries and verifies every
signature using the relevant quorum's record keys. The record reader must
also enforce lifecycle order and check fingerprints against the full stream
of entries, bodies and named objects. -/
namespace SafeVote.Format2.Close
open Cbor Profile

abbrev Field := { b : Bytes // b.size ≤ headerLimit }
abbrev Pairs (α : Type) (minimum : Nat) :=
  { xs : List (α × Field) // minimum ≤ xs.length ∧ xs.length ≤ headerLimit }

structure Body where
  kind : Token
  size : UInt64
  root : Digest
  prints : Pairs Token 0
  signers : Pairs UInt64 1

def Body.fingerprints (b : Body) : List (Token × Bytes) :=
  b.prints.val.map fun (name, value) => (name, value.val)

def Body.signatures (b : Body) : List (UInt64 × Bytes) :=
  b.signers.val.map fun (index, value) => (index, value.val)

private def pair {α : Type} (key : Codec α) : Codec (α × Field) :=
  (Codec.record (.field key (.field (.bytesUpTo headerLimit) .nil))).iso
    (fun (k,v,()) => (k,v)) (fun (k,v) => (k,v,()))

def codec : Codec Body :=
  (Codec.record (.field .token (.field .uint64 (.field (.bytes 32)
    (.field (.list (pair .token) 0 headerLimit)
    (.field (.list (pair .uint64) 1 headerLimit) .nil)))))).iso
    (fun (k,n,r,f,s,()) => ⟨k,n,r,f,s⟩)
    (fun b => (b.kind,b.size,b.root,b.prints,b.signers,()))

def publicFields (b : Body) : List Value := [.text b.kind.val, .uint b.size, .bytes b.root.val]

def statement (b : Body) : List Value :=
  publicFields b ++ [.array (b.prints.val.map (pair Codec.token).enc)]

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array (b.signers.val.map (pair Codec.uint64).enc)]) :=
  rfl

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "close-row", .uint version, .array (statement b)])

private def projection (b : Body) : List Value → Bool
  | [.text k, .uint n, .bytes r] => k == b.kind.val && n == b.size && r == b.root.val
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

/-- A linear scan suffices for strict order, including bytewise token order. -/
private def increasing {α : Type} [LT α] [DecidableLT α] : List α → Bool
  | a :: b :: tail => decide (a < b) && increasing (b :: tail)
  | _ => true

private theorem increasing_ok {α : Type} [LT α] [DecidableLT α]
    [Trans (α := α) (β := α) (γ := α) (· < ·) (· < ·) (· < ·)]
    {xs : List α} (ok : increasing xs = true) : xs.Pairwise (· < ·) := by
  induction xs with
  | nil => exact .nil
  | cons a xs ih =>
    cases xs with
    | nil => simp
    | cons b tail =>
      simp only [increasing, Bool.and_eq_true, decide_eq_true_eq] at ok
      have rest := ih ok.2
      refine List.pairwise_cons.mpr ⟨?_, rest⟩
      intro c hc
      rcases List.mem_cons.mp hc with eq | mem
      · exact eq.symm ▸ ok.1
      · exact Trans.trans ok.1 ((List.pairwise_cons.mp rest).1 c mem)

/-- Use the same allocation preflight budget as the definition reader. -/
def bind (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "close-row" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > headerLimit then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !withinNodes raw 262144 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, headerLimit⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "close-row" ∧ entry.version = version ∧
    raw = codec.encode b ∧ entry.bodyDigest.val = sha raw ∧
    entry.id.val = sha (signingInput version code b) ∧ entry.publicFields = publicFields b := by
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

def context : Bytes := "sv2/mldsa65-p384-slh192s/close-row".toUTF8

def recordKeys (a : Authorities.Block) (kind : String) : Array Bytes :=
  if kind == "voting" then a.witnesses.toArray.map (·.recordKey.pub)
  else a.canvass.toArray.map (·.recordKey.pub)

def threshold (a : Authorities.Block) (kind : String) : Nat :=
  if kind == "voting" then a.witnessThreshold.toNat else a.canvassThreshold.toNat

/-- Both close and count statements commit to the ordered fingerprint list. -/
def orderedPrints (prints : List (Token × Bytes)) : Bool :=
  increasing (prints.map (·.1.val.toUTF8))

theorem orderedPrints_ok {prints : List (Token × Bytes)} (ok : orderedPrints prints = true) :
    (prints.map (·.1.val.toUTF8)).Pairwise (· < ·) := increasing_ok ok

def recordSignature (ctx key msg sig : Bytes) : Bool :=
  Sig.verify (.compositeSlhDsa ElectionLock.algorithm Sig.SlhDsa.sha2_192s ElectionLock.slhContext)
    key msg sig ctx

def signatureOK (key msg sig : Bytes) : Bool := recordSignature context key msg sig

private def signed (keys : Array Bytes) (ctx msg : Bytes) (s : UInt64 × Bytes) : Bool :=
  match keys[s.1.toNat]? with
  | none => false
  | some key => recordSignature ctx key msg s.2

/-- Callers select the role and the signature domain from the row type.
    Authority validation is retained separately by each verified row. -/
structure Quorum (a : Authorities.Block) (kind : String) (ctx msg : Bytes)
    (signatures : List (UInt64 × Bytes)) : Type where
  enough : threshold a kind ≤ signatures.length
  distinct : (signatures.map Prod.fst).Pairwise (· < ·)
  verified : ∀ s ∈ signatures, ∃ key, (recordKeys a kind)[s.1.toNat]? = some key ∧
    recordSignature ctx key msg s.2 = true

def quorum (a : Authorities.Block) (kind : String) (ctx msg : Bytes)
    (signatures : List (UInt64 × Bytes)) : Option (Quorum a kind ctx msg signatures) := do
  if enough : threshold a kind ≤ signatures.length then
    if distinct : increasing (signatures.map Prod.fst) = true then
      if ok : signatures.all (signed (recordKeys a kind) ctx msg) = true then
        return ⟨enough, increasing_ok distinct, by
          intro s mem
          have good := List.all_eq_true.mp ok s mem
          unfold signed at good
          split at good
          · cases good
          · exact ⟨_, by assumption, good⟩⟩
  none

theorem Quorum.allParts {a : Authorities.Block} {kind : String} {ctx msg : Bytes}
    {ss : List (UInt64 × Bytes)} (q : Quorum a kind ctx msg ss) {s : UInt64 × Bytes}
    (mem : s ∈ ss) :
    ∃ key, (recordKeys a kind)[s.1.toNat]? = some key ∧
      key.size = 2097 ∧ s.2.size = 19629 ∧
      ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
          Sig.Composite.trad ElectionLock.algorithm,
          Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key s.2,
        part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm msg ctx)
          part.2.2 = true := by
  obtain ⟨key, found, ok⟩ := q.verified s mem
  unfold recordSignature at ok
  obtain ⟨width, length⟩ := Sig.size_of_compositeSlhDsa ok
  exact ⟨key, found, width, length, fun _ member => Sig.parts_of_compositeSlhDsa ok member⟩

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest) (kind : String)
    (prior : List Bytes) (entry : LogEntry) (raw : Bytes) where
  body : Body
  validated : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  supported : body.kind.val = "voting" ∨ body.kind.val = "canvass"
  expected : body.kind.val = kind
  position : body.size.toNat = prior.length
  rooted : body.root.val = Log.mth prior
  ordered : (body.fingerprints.map (·.1.val.toUTF8)).Pairwise (· < ·)
  enough : threshold a kind ≤ body.signatures.length
  distinct : (body.signatures.map Prod.fst).Pairwise (· < ·)
  verified : ∀ s ∈ body.signatures, ∃ key, (recordKeys a kind)[s.1.toNat]? = some key ∧
    signatureOK key (signingInput version code body) s.2 = true

def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (kind : String) (prior : List Bytes)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code kind prior entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    if known : b.kind.val = "voting" ∨ b.kind.val = "canvass" then
      if ordered : orderedPrints b.fingerprints = true then
        if expected : b.kind.val = kind then
          if position : b.size.toNat = prior.length ∧ b.root.val = Log.mth prior then
            let some q := quorum a kind context (signingInput version code b) b.signatures
              | throw "close.quorum"
            return ⟨b, valid, bound, known, expected, position.1, position.2,
              orderedPrints_ok ordered, q.enough, q.distinct, q.verified⟩
          throw "close.root"
        throw "close.order"
    throw "encoding.shape"

def verify (a : Authorities.Block) (version : UInt64) (code : Digest) (kind : String)
    (prior : List Bytes) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code kind prior entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code kind prior entry raw

variable {a : Authorities.Block} {v : UInt64} {code : Digest} {kind : String}
  {prior : List Bytes} {entry : LogEntry} {raw : Bytes}

def Checked.fingerprints (c : Checked a v code kind prior entry raw) : List (Token × Bytes) :=
  c.body.fingerprints

theorem Checked.separated (c : Checked a v code kind prior entry raw) :
    a.components.Nodup := (Authorities.validate_ok c.validated).2.2.2.2

theorem Checked.projected (c : Checked a v code kind prior entry raw) :
    entry.publicFields = [.text kind, .uint c.body.size, .bytes (Log.mth prior)] := by
  rw [(bind_ok c.bound).2.2.2.2.2.2, publicFields, c.expected, c.rooted]

/-- Every submitted member, including any beyond the threshold, passed
    all three component verifiers at its declared zero-based key index. -/
theorem Checked.allParts (c : Checked a v code kind prior entry raw)
    {s : UInt64 × Bytes} (mem : s ∈ c.body.signatures) :
    let msg := signingInput v code c.body
    entry.id.val = sha msg ∧ ∃ key, (recordKeys a kind)[s.1.toNat]? = some key ∧
      key.size = 2097 ∧ s.2.size = 19629 ∧
      ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
          Sig.Composite.trad ElectionLock.algorithm,
          Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key s.2,
        part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm msg context)
          part.2.2 = true := by
  have q : Quorum a kind context (signingInput v code c.body) c.body.signatures :=
    ⟨c.enough, c.distinct, c.verified⟩
  exact ⟨(bind_ok c.bound).2.2.2.2.2.1, q.allParts mem⟩

end SafeVote.Format2.Close
