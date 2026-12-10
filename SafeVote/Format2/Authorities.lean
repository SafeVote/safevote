import SafeVote.Log.Policy
import SafeVote.Format2.ElectionLock
import SafeVote.Format2.RollAmendment

/-! # Format 2 authority block (§§4.4, 4.6, 5.2)

The definition supplies one block, never keys from a submitted row. Reading
the block checks internal consistency only. The caller must authenticate the
enclosing definition and use these roles from that same definition. -/

namespace SafeVote.Format2.Authorities
open Cbor Profile

structure SigKey where
  sigtype : Token
  pub : Bytes

structure Signer where
  key : SigKey
  recordKey : SigKey

structure Intake where
  origin : String
  key : SigKey

structure Witness where
  name : String
  key : SigKey
  recordKey : SigKey

structure Guardian where
  index : UInt64
  key : SigKey
  recordKey : SigKey
  affiliation : Token

structure Block where
  issuer : Signer
  reviewer : Signer
  intake : Intake
  witnesses : List Witness
  witnessThreshold : UInt64
  canvass : List Signer
  canvassThreshold : UInt64
  threshold : UInt64
  guardians : List Guardian

/-! ## Canonical shape -/

private def bytes : Codec Bytes where
  enc := .bytes
  dec
    | .bytes b => .ok b
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v _ h := by cases v <;> cases h; rfl

private def text : Codec String where
  enc := .text
  dec
    | .text s => .ok s
    | _ => .error .wrongType
  dec_enc _ := rfl
  enc_dec v _ h := by cases v <;> cases h; rfl

/-- Decode members in order and stop at the first malformed one. The
    reader bounds input first and checks the three nonempty lists below. -/
private def members {α : Type} (c : Codec α) : Codec (List α) where
  enc xs := .array (xs.map c.enc)
  dec
    | .array vs => (Codec.readAll c.dec vs #[]).map Array.toList
    | _ => .error .wrongType
  dec_enc xs := by simp [Codec.readAll_enc, Except.map]
  enc_dec v xs ok := by
    cases v with
    | array vs =>
      cases h : Codec.readAll c.dec vs #[] with
      | error => simp [h, Except.map] at ok
      | ok found =>
        obtain ⟨ys, hf, hm⟩ := Codec.enc_readAll c h
        simp only [h, Except.map, Except.ok.injEq] at ok
        subst xs
        simp only [hf, List.nil_append, hm]
    | _ => cases ok

def SigKey.codec : Codec SigKey :=
  (Codec.record (.field .token (.field bytes .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun k => (k.sigtype, k.pub, ()))

def Signer.codec : Codec Signer :=
  (Codec.record (.field SigKey.codec (.field SigKey.codec .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun s => (s.key, s.recordKey, ()))

def Intake.codec : Codec Intake :=
  (Codec.record (.field text (.field SigKey.codec .nil))).iso
    (fun t => ⟨t.1, t.2.1⟩) (fun i => (i.origin, i.key, ()))

def Witness.codec : Codec Witness :=
  (Codec.record (.field text (.field SigKey.codec (.field SigKey.codec .nil)))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1⟩) (fun w => (w.name, w.key, w.recordKey, ()))

def Guardian.codec : Codec Guardian :=
  (Codec.record (.field .uint64 (.field SigKey.codec (.field SigKey.codec
    (.field .token .nil))))).iso
    (fun t => ⟨t.1, t.2.1, t.2.2.1, t.2.2.2.1⟩)
    (fun g => (g.index, g.key, g.recordKey, g.affiliation, ()))

private def quorum {α : Type} (c : Codec α) : Codec (List α × UInt64 × Unit) :=
  .record (.field (members c) (.field .uint64 .nil))

/-- Guardians put the threshold first. Both quorums put it last. -/
def codec : Codec Block :=
  let guardians := Codec.record (.field .uint64 (.field (members Guardian.codec) .nil))
  (Codec.record (.field Signer.codec (.field Signer.codec (.field Intake.codec
    (.field (quorum Witness.codec) (.field (quorum Signer.codec) (.field guardians .nil))))))).iso
    (fun (i, r, intake, (ws, w, ()), (cs, c, ()), (k, gs, ()), ()) =>
      ⟨i, r, intake, ws, w, cs, c, k, gs⟩)
    (fun b => (b.issuer, b.reviewer, b.intake, (b.witnesses, b.witnessThreshold, ()),
      (b.canvass, b.canvassThreshold, ()), (b.threshold, b.guardians, ()), ()))

/-! ## Projections of the same block -/

def Block.trust (b : Block) : Log.CheckpointTrust :=
  ⟨b.intake.origin.toUTF8, b.intake.key.pub, b.witnesses.map fun w => (w.name.toUTF8, w.key.pub),
   b.witnessThreshold.toNat⟩

def Block.recordKeys (b : Block) : ElectionLock.Keys :=
  ⟨b.issuer.recordKey.pub, b.reviewer.recordKey.pub⟩

def Block.rowKeys (b : Block) : RollAmendment.Keys :=
  ⟨b.issuer.key.pub, b.reviewer.key.pub⟩

private def Block.others (b : Block) : List Signer :=
  (b.witnesses.map fun w => ⟨w.key, w.recordKey⟩) ++ b.canvass ++
    b.guardians.map fun g => ⟨g.key, g.recordKey⟩

/-- Every official key in declaration order, including the intake's one
    row key. This is the exclusion list for voter credentials. -/
def Block.authorities (b : Block) : List Bytes :=
  [b.issuer.key.pub, b.issuer.recordKey.pub, b.reviewer.key.pub, b.reviewer.recordKey.pub,
    b.intake.key.pub] ++ b.others.flatMap fun s => [s.key.pub, s.recordKey.pub]

def Block.components (b : Block) : List Bytes :=
  b.authorities.flatMap fun key =>
    [Credential.mlKey key, Credential.ecKey key] ++
      if key.size = 2097 then [ElectionLock.slhKey key] else []

/-! ## Validation -/

private def SigKey.registered (key : SigKey) (record : Bool) : Bool :=
  key.sigtype.val == (if record then "mldsa65-p384-slh192s" else "mldsa65-p384") &&
    key.pub.size == (if record then 2097 else 2049) && Credential.validPoint key.pub

private def Signer.registered (s : Signer) : Bool :=
  s.key.registered false && s.recordKey.registered true

def Block.registered (b : Block) : Bool :=
  b.issuer.registered && b.reviewer.registered && b.intake.key.registered false &&
    b.others.all Signer.registered

/-- Compare exact component bytes, without assuming collision resistance or
    performing a quadratic pairwise search. -/
private def unique (seen : Std.TreeSet Bytes) : List Bytes → Bool
  | [] => true
  | x :: xs => if x ∈ seen then false else unique (seen.insert x) xs

private theorem unique_ok {seen : Std.TreeSet Bytes} {xs : List Bytes}
    (ok : unique seen xs = true) : xs.Nodup ∧ ∀ x ∈ xs, x ∉ seen := by
  induction xs generalizing seen with
  | nil => simp
  | cons x xs ih =>
    rw [unique] at ok
    split at ok
    · cases ok
    · rename_i fresh
      obtain ⟨distinct, rest⟩ := ih ok
      refine ⟨List.nodup_cons.mpr ⟨fun h => rest x h Std.TreeSet.mem_insert_self, distinct⟩, ?_⟩
      intro a mem
      rcases List.mem_cons.mp mem with rfl | later
      · exact fresh
      · exact fun h => rest a later (Std.TreeSet.mem_insert.mpr (.inr h))

def Block.names (b : Block) : List Bytes := b.trust.origin :: b.trust.witnesses.map Prod.fst

private def validName (name : Bytes) : Bool :=
  Log.cosignerName name && (Log.utf8 name).any fun cs =>
    cs.all fun c => c < 127 || 159 < c

/-- Check every one-based index and count each affiliation once per entry. -/
def Block.rosterOK (b : Block) : Bool := Id.run do
  let k := b.threshold.toNat
  unless 2 ≤ k && k ≤ b.guardians.length do return false
  let mut counts : Std.TreeMap String Nat := ∅
  for g in b.guardians, i in [:b.guardians.length] do
    unless g.index.toNat == i + 1 do return false
    let n := counts.getD g.affiliation.val 0 + 1
    if n ≥ k then return false
    counts := counts.insert g.affiliation.val n
  return true

def Block.quorumsOK (b : Block) : Bool :=
  0 < b.witnessThreshold.toNat && b.witnessThreshold.toNat ≤ b.witnesses.length &&
  0 < b.canvassThreshold.toNat && b.canvassThreshold.toNat ≤ b.canvass.length

def validate (b : Block) : Check Unit :=
  if b.witnesses.isEmpty || b.canvass.isEmpty || b.guardians.isEmpty then .error "encoding.shape"
  else if !b.registered then .error "definition.registry"
  else if b.quorumsOK && b.rosterOK && b.names.all validName && unique ∅ b.names &&
      unique ∅ b.components then .ok ()
  else .error "definition.invalid"

theorem validate_ok {b : Block} (ok : validate b = .ok ()) :
    b.registered = true ∧ b.quorumsOK = true ∧ b.rosterOK = true ∧
    b.names.Nodup ∧ b.components.Nodup := by
  unfold validate at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  rename_i registered
  split at ok
  · rename_i checked
    simp only [Bool.and_eq_true] at checked
    simp at registered
    exact ⟨registered, checked.1.1.1.1, checked.1.1.1.2,
      (unique_ok checked.1.2).1, (unique_ok checked.2).1⟩
  · cases ok

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Embedded reader. The enclosing definition reader owns its byte and node bounds. -/
def parse (v : Value) : Check Block := do
  let b ← (codec.dec v).mapError refusal
  validate b
  return b

theorem parse_ok {v : Value} {b : Block} (ok : parse v = .ok b) :
    v = codec.enc b ∧ validate b = .ok () := by
  unfold parse at ok
  cases h : codec.dec v with
  | error => simp [h, Except.mapError, Bind.bind, Except.bind] at ok
  | ok found =>
    cases good : validate found with
    | error => simp [h, Except.mapError, Bind.bind, Except.bind, good] at ok
    | ok =>
      simp only [h, Except.mapError, Bind.bind, Except.bind, good, pure, Except.pure,
        Except.ok.injEq] at ok
      subst b
      exact ⟨(codec.enc_dec v found h).symm, good⟩

def maxBytes : Nat := 16 * 1024 * 1024

/-- A signer contributes at most nine nodes and at least 4,146 key bytes.
    The fixed framing, two officers and intake take fewer than 32 nodes. -/
def maxNodes : Nat := 32 + 9 * (maxBytes / 4146)

def read (raw : Bytes) : Check Block :=
  if raw.size > maxBytes then .error "row.oversize"
  else if !withinNodes raw maxNodes 1 0 then .error "limits.exceeded"
  else match Cbor.decode ⟨5, maxBytes⟩ raw with
    | .error e => .error e.code
    | .ok v => parse v

theorem read_ok {raw : Bytes} {b : Block} (ok : read raw = .ok b) :
    raw = codec.encode b ∧ validate b = .ok () := by
  unfold read at ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  split at ok
  · cases ok
  · rename_i v decoded
    obtain ⟨eq, valid⟩ := parse_ok ok
    rw [eq] at decoded
    exact ⟨(Cbor.decode_ok decoded).1, valid⟩

end SafeVote.Format2.Authorities
