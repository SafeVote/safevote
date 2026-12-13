import SafeVote.Format2.CountPath

/-! # Canvass signatures for an open-path count (§10.2)

The signed entry binds its totals, write-ins, certificate and fingerprints.
The caller supplies the authority roster and code from the witnessed election.
Comparing these numbers and the certificate to the opened ballots is a
separate tally check. -/
namespace SafeVote.Format2.OpenCountRow
open Profile Cbor

def message (code : Digest) (b : CountPath.OpenBody) : Bytes :=
  CountPath.signingInput 1 code (.opened b)

def signatures (b : CountPath.OpenBody) : List (UInt64 × Bytes) :=
  b.signers.val.map fun (i,s) => (i,s.val)

private def publicOK (id : Token) : List Value → Bool
  | [.text contest,.text path] => contest == id.val && path == "open"
  | _ => false

private theorem public_ok {id : Token} {fields} (h : publicOK id fields = true) :
    fields = [.text id.val,.text "open"] := by
  unfold publicOK at h
  split at h
  · obtain ⟨rfl,rfl⟩ := Bool.and_eq_true_iff.mp h |>.imp beq_iff_eq.mp beq_iff_eq.mp
    rfl
  · cases h

private def refusal : Refusal → String
  | .wrongType | .wrongLength | .outOfRange | .unknownValue => "encoding.shape"
  | e => e.code

structure Bound (code : Digest) (wire raw : Bytes) where
  entry : LogEntry
  body : CountPath.OpenBody
  readEntry : LogEntry.decode ⟨16,Log.maxEntryBytes⟩ wire = .ok entry
  critical : entry.critical = true
  kind : entry.rowType.val = "count-row" ∧ entry.version = 1
  readBody : CountPath.codec.decode ⟨16,CountRow.maxBytes⟩ raw = .ok (.opened body)
  digest : entry.bodyDigest.val = sha raw
  id : entry.id.val = sha (message code body)
  projection : entry.publicFields = [.text body.contestId.val,.text "open"]

/-- Bind the signed body's statement to its entry. Authorization additionally
    requires checking the signatures against the pinned canvass roster. -/
def bind (code : Digest) (wire raw : Bytes) : Check (Bound code wire raw) := do
  match readEntry : LogEntry.decode ⟨16,Log.maxEntryBytes⟩ wire with
  | .error e => throw e
  | .ok entry =>
    if crit : entry.critical = true then
      if kind : entry.rowType.val = "count-row" ∧ entry.version = 1 then
        require (raw.size ≤ CountRow.maxBytes) "row.oversize"
        if digest : entry.bodyDigest.val = sha raw then
          require (withinNodes raw CountRow.maxNodes 1 0) "limits.exceeded"
          match readBody : CountPath.codec.decode ⟨16,CountRow.maxBytes⟩ raw with
          | .error e => throw (refusal e)
          | .ok (.sum _) => throw "encoding.shape"
          | .ok (.opened b) =>
            if id : entry.id.val = sha (message code b) then
              if proj : publicOK b.contestId entry.publicFields then
                return ⟨entry,b,readEntry,crit,kind,readBody,digest,id,public_ok proj⟩
              throw "row.public"
            throw "row.id"
        throw "row.body-digest"
      throw "row.unknown-critical"
    throw "encoding.shape"

structure Signed (a : Authorities.Block) (code : Digest) (wire raw : Bytes) extends Bound code wire raw where
  validated : Authorities.validate a = .ok ()
  printsOrdered : (body.prints.val.map (·.1.val.toUTF8)).Pairwise (· < ·)
  writesOrdered : (body.writeIns.val.map (·.1.val.toUTF8)).Pairwise (· < ·)
  quorum : Close.Quorum a "canvass" CountRow.context (message code body) (signatures body)

def authenticateWith (a : Authorities.Block) (valid : Authorities.validate a = .ok ())
    (code : Digest) (wire raw : Bytes) : Check (Signed a code wire raw) := do
  let b ← bind code wire raw
  if prints : Close.increasing (b.body.prints.val.map (·.1.val.toUTF8)) then
    if writes : Close.increasing (b.body.writeIns.val.map (·.1.val.toUTF8)) then
      let some quorum := Close.quorum a "canvass" CountRow.context (message code b.body) (signatures b.body)
        | throw "row.signature"
      return ⟨b,valid,Close.increasing_ok prints,Close.increasing_ok writes,quorum⟩
  throw "encoding.shape"

def authenticate (a : Authorities.Block) (code : Digest) (wire raw : Bytes) : Check (Signed a code wire raw) :=
  match valid : Authorities.validate a with
  | .error e => .error e
  | .ok () => authenticateWith a valid code wire raw

/-- The log leaf binds the canonical signed body and public projection, while
    the statement ID binds the same open-path fields without the signatures. -/
theorem Signed.canonical {a code wire raw} (s : Signed a code wire raw) :
    wire = LogEntry.codec.encode s.entry ∧ raw = CountPath.codec.encode (.opened s.body) ∧
    s.entry.publicFields = CountPath.publicFields (.opened s.body) ∧
    s.entry.bodyDigest.val = sha raw ∧ s.entry.id.val = sha (message code s.body) :=
  ⟨(LogEntry.decode_ok s.readEntry).1,CountPath.codec.encode_of_decode s.readBody,
    s.projection,s.digest,s.id⟩

/-- Every distinct index in the threshold quorum refers to a canvass record
    key, and each of the three signature components verifies under the
    count-row context against the open-path statement for this election. -/
theorem Signed.canvass_signatures {a code wire raw} (s : Signed a code wire raw) :
    a.canvassThreshold.toNat ≤ (signatures s.body).length ∧
    ((signatures s.body).map Prod.fst).Pairwise (· < ·) ∧ ∀ m ∈ signatures s.body,
      ∃ key, (Close.recordKeys a "canvass")[m.1.toNat]? = some key ∧
        key.size = 2097 ∧ m.2.size = 19629 ∧
        ∀ part ∈ Sig.slices [Sig.Composite.mldsa ElectionLock.algorithm,
            Sig.Composite.trad ElectionLock.algorithm,
            Sig.slhDsa Sig.SlhDsa.sha2_192s ElectionLock.slhContext] key m.2,
          part.1.verify part.2.1 (Sig.Composite.representative ElectionLock.algorithm
            (message code s.body) CountRow.context) part.2.2 = true :=
  ⟨s.quorum.enough,s.quorum.distinct,fun _ m => s.quorum.allParts m⟩

end SafeVote.Format2.OpenCountRow
