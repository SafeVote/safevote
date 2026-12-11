import SafeVote.Format2.Close
import SafeVote.Format2.SumGroups

/-! # Signed sum count rows (§§2.4–5, 5.2, 10.1)

Read canonical CBOR, bind the complete count statement to its entry and
verify the canvass record signatures. The caller must verify log placement,
fingerprints, contest coverage, cell membership, share proofs and totals. -/

namespace SafeVote.Format2.CountRow
open Cbor Profile

def maxBytes : Nat := 64 * 1024 * 1024
/-- Local allocation guard before constructing the CBOR tree. -/
def maxNodes : Nat := 1048576

abbrev Factor := Bytes × (Bytes × Bytes)
abbrev Share := UInt64 × List Factor

structure Group where
  group : SumGroups.Group
  totals : List Nat
  shares : List Share

/- The wire representation retains the unsigned integer widths and
   nonempty arrays. Project these to the arithmetic readers only after
   decoding. Factor and scalar widths depend on the selected suite. -/
abbrev Field := { b : Bytes // b.size ≤ maxBytes }
abbrev Items (α : Type) (lo : Nat) :=
  { xs : List α // lo ≤ xs.length ∧ xs.length ≤ maxBytes }
abbrev RawFactor := Field × (Field × Field)
abbrev RawShare := UInt64 × Items RawFactor 1

structure RawGroup where
  cells : Items SumGroups.Cell 1
  ballots : UInt64
  totals : Items UInt64 1
  shares : Items RawShare 1

structure Body where
  contestId : Token
  rows : Items RawGroup 0
  prints : Items (Token × Field) 0
  signers : Items (UInt64 × Field) 1

def RawGroup.view (g : RawGroup) : Group :=
    ⟨⟨g.cells.val,g.ballots.toNat⟩, g.totals.val.map UInt64.toNat,
     g.shares.val.map fun (i,fs) =>
       (i,fs.val.map fun (f,c,v) => (f.val,c.val,v.val))⟩

def Body.groups (b : Body) : List Group := b.rows.val.map RawGroup.view

def Body.fingerprints (b : Body) : List (Token × Bytes) :=
  b.prints.val.map fun (name,value) => (name,value.val)

def Body.signatures (b : Body) : List (UInt64 × Bytes) :=
  b.signers.val.map fun (index,value) => (index,value.val)

def pair {α β : Type} (a : Codec α) (b : Codec β) : Codec (α × β) :=
  (Codec.record (.field a (.field b .nil))).iso
    (fun (x,y,()) => (x,y)) (fun (x,y) => (x,y,()))

def field : Codec Field := .bytesUpTo maxBytes

private def cell : Codec SumGroups.Cell :=
  (pair Codec.token Codec.token).iso (fun (u,c) => ⟨u,c⟩) (fun c => (c.unitId,c.category))

def shareCodec : Codec RawShare :=
  pair Codec.uint64 (Codec.list (pair field (pair field field)) 1 maxBytes)

def groupCodec : Codec RawGroup :=
  let share := shareCodec
  (Codec.record (.field (.list cell 1 maxBytes) (.field .uint64
    (.field (.list .uint64 1 maxBytes) (.field (.list share 1 maxBytes) .nil))))).iso
    (fun (cs,n,ts,ss,()) => ⟨cs,n,ts,ss⟩) (fun g => (g.cells,g.ballots,g.totals,g.shares,()))

def fingerprintsCodec : Codec (Items (Token × Field) 0) := .list (pair .token field) 0 maxBytes

def signaturesCodec : Codec (Items (UInt64 × Field) 1) := .list (pair .uint64 field) 1 maxBytes

def codec : Codec Body :=
  let path : Codec Unit := .enumeration [()] (fun _ => "sum")
  (Codec.record (.field .token (.field path (.field (.list groupCodec 0 maxBytes)
    (.field fingerprintsCodec
    (.field signaturesCodec .nil)))))).iso
    (fun (id,(),gs,fs,ss,()) => ⟨id,gs,fs,ss⟩)
    (fun b => (b.contestId,(),b.rows,b.prints,b.signers,()))

def publicFields (b : Body) : List Value := [.text b.contestId.val, .text "sum"]

def unsigned (id : Token) (rows : List RawGroup) (prints : List (Token × Field)) : List Value :=
  [.text id.val, .text "sum", .array (rows.map groupCodec.enc),
    .array (prints.map (pair Codec.token field).enc)]

def statement (b : Body) : List Value := unsigned b.contestId b.rows.val b.prints.val

theorem body_fields (b : Body) :
    codec.enc b = .array (statement b ++ [.array (b.signers.val.map (pair Codec.uint64 field).enc)]) :=
  rfl

def statementInput (version : UInt64) (code : Digest) (fields : List Value) : Bytes :=
  "sv2/id".toUTF8.push 0 ++ Cbor.encode (.array
    [.bytes code.val, .text "count-row", .uint version, .array fields])

def signingInput (version : UInt64) (code : Digest) (b : Body) : Bytes :=
  statementInput version code (statement b)

private def projection (b : Body) : List Value → Bool
  | [.text id, .text path] => id == b.contestId.val && path == "sum"
  | _ => false

private theorem projection_ok {b : Body} {fields : List Value} (ok : projection b fields = true) :
    fields = publicFields b := by
  unfold projection at ok
  split at ok
  · simp only [Bool.and_eq_true, beq_iff_eq] at ok
    rw [ok.1, ok.2]
    rfl
  · cases ok

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

/-- Bind the exact canonical signed bytes and the public contest and path. -/
def bind (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) : Check Body :=
  if entry.critical = false then .error "encoding.shape"
  else if entry.rowType.val ≠ "count-row" ∨ entry.version ≠ version then .error "row.unknown-critical"
  else if raw.size > maxBytes then .error "row.oversize"
  else if entry.bodyDigest.val ≠ sha raw then .error "row.body-digest"
  else if !withinNodes raw maxNodes 1 0 then .error "limits.exceeded"
  else match codec.decode ⟨16, maxBytes⟩ raw with
    | .error e => .error (refusal e)
    | .ok b =>
      if entry.id.val ≠ sha (signingInput version code b) then .error "row.id"
      else if projection b entry.publicFields then .ok b
      else .error "row.public"

theorem bind_ok {version : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes} {b : Body}
    (ok : bind version code entry raw = .ok b) :
    entry.critical = true ∧ entry.rowType.val = "count-row" ∧ entry.version = version ∧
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

def context : Bytes := "sv2/mldsa65-p384-slh192s/count-row".toUTF8

structure Checked (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) where
  body : Body
  validated : Authorities.validate a = .ok ()
  bound : bind version code entry raw = .ok body
  ordered : (body.fingerprints.map (·.1.val.toUTF8)).Pairwise (· < ·)
  quorum : Close.Quorum a "canvass" context (signingInput version code body) body.signatures

def verifyWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (version : UInt64) (code : Digest) (entry : LogEntry) (raw : Bytes) :
    Check (Checked a version code entry raw) := do
  match bound : bind version code entry raw with
  | .error reason => throw reason
  | .ok b =>
    if ordered : Close.orderedPrints b.fingerprints = true then
      let some q := Close.quorum a "canvass" context (signingInput version code b) b.signatures
        | throw "row.signature"
      return ⟨b, valid, bound, Close.orderedPrints_ok ordered, q⟩
    throw "encoding.shape"

def verify (a : Authorities.Block) (version : UInt64) (code : Digest)
    (entry : LogEntry) (raw : Bytes) : Check (Checked a version code entry raw) :=
  match valid : Authorities.validate a with
  | .error reason => .error reason
  | .ok _ => verifyWith a valid version code entry raw

variable {a : Authorities.Block} {v : UInt64} {code : Digest} {entry : LogEntry} {raw : Bytes}

theorem Checked.separated (c : Checked a v code entry raw) :
    a.components.Nodup := (Authorities.validate_ok c.validated).2.2.2.2

theorem Checked.projected (c : Checked a v code entry raw) :
    entry.publicFields = [.text c.body.contestId.val, .text "sum"] :=
  (bind_ok c.bound).2.2.2.2.2.2

theorem Checked.allParts (c : Checked a v code entry raw)
    {s : UInt64 × Bytes} (mem : s ∈ c.body.signatures) :
    let msg := signingInput v code c.body
    entry.id.val = sha msg ∧ ∃ key, (Close.recordKeys a "canvass")[s.1.toNat]? = some key ∧
      key.size = 2097 ∧ s.2.size = 19629 ∧
      ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
          Sig.Composite.trad ElectionLock.algorithm,
          Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key s.2,
        part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm msg context)
          part.2.2 = true :=
  ⟨(bind_ok c.bound).2.2.2.2.2.1, c.quorum.allParts mem⟩

end SafeVote.Format2.CountRow
