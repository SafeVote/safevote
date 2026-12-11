import SafeVote.Format2.CeremonyCommit
import SafeVote.Format2.CeremonyKeys
import SafeVote.Format2.CeremonyShare
import SafeVote.Cbor.SizeBounds

/-! # Recipient check for one directed integer ceremony share (§§9.2–9.3)

The caller supplies rows from one authenticated definition and an opener.
The proof records exactly what that opener returned for the specified request.
It does not validate the transport key, implement HPKE or establish that the
opener decrypted the supplied bytes. Use only public synthetic inputs here:
the integer arithmetic is variable-time. No private data enters public replay. -/

namespace SafeVote.Format2.OpenedShare
open Profile Cbor

structure Request where
  transportPub : Bytes
  info : Bytes
  aad : Bytes
  wrapped : Bytes

abbrev Opener := Request → Option Bytes

def info (hd : Digest) (i j : UInt64) : Bytes :=
  "sv2/share".toUTF8.push 0 ++ Cbor.encode (.array [.bytes hd.val, .uint i, .uint j])

/-- The un-hashed transport context fixes the definition context and direction. -/
theorem info_fixes {hd hd' : Digest} {i j i' j' : UInt64}
    (same : info hd i j = info hd' i' j') : hd = hd' ∧ i = i' ∧ j = j' := by
  have size : (Cbor.encode (.array [.bytes hd.val, .uint i, .uint j])).size < 2^64 := by
    simp only [encode_array, encodeAll_cons, encodeAll_nil, encode_bytes, encode_uint,
      ByteArray.size_append, ByteArray.size_empty, List.length_cons, List.length_nil, Nat.reduceAdd, hd.property]
    have := head_bound 4 3
    have := head_bound 2 32
    have := head_bound 0 i.toNat
    have := head_bound 0 j.toNat
    omega
  unfold info at same
  have eq := Cbor.encode_injective size ((ByteArray.append_right_inj _).mp same)
  simp only [Value.array.injEq, List.cons.injEq, Value.bytes.injEq, Value.uint.injEq,
    and_true] at eq
  exact ⟨Subtype.ext eq.1, eq.2⟩

/-- Arithmetic only. The checked commitments and recipient index come from
    the signed rows below. A single polynomial evaluation may be zero. -/
def validOpening (commitments : List Bytes) (recipient : UInt64) (opened : Bytes) : Bool :=
  GuardianProof.validScalar opened &&
    power g (num opened) == CeremonyKeys.evaluate (commitments.map num) recipient.toNat

variable {d : Digest} {a : Authorities.Block} {i j : UInt64}
    {se re : CeremonyCommit.Evidence} {e : CeremonyShare.Evidence}

def request (recipient : CeremonyCommit.Checked 1 d a j re) (senderIndex : UInt64)
    (wrapped : Bytes) : Request :=
  ⟨recipient.body.transportPub.val, info (ElectionContext.definition d) senderIndex j, .empty, wrapped⟩

/-- An external opener receives precisely the packet and key authenticated by the two rows. -/
structure Prepared (recipient : CeremonyCommit.Checked 1 d a j re)
    (share : CeremonyShare.Checked 1 d a i j e) (wrapped : Bytes) where
  input : Request
  exactInput : input = request recipient i wrapped
  width : wrapped.size = 1665 + 32 + 16
  digest : share.body.wrappedDigest.val = sha wrapped

def prepare (recipient : CeremonyCommit.Checked 1 d a j re)
    (share : CeremonyShare.Checked 1 d a i j e) (wrapped : Bytes) :
    Check (Prepared recipient share wrapped) := do
  if width : wrapped.size = 1665 + 32 + 16 then
    if digest : share.body.wrappedDigest.val = sha wrapped then
      return ⟨request recipient i wrapped, rfl, width, digest⟩
  throw "ceremony.share"

structure Checked (sender : CeremonyCommit.Checked 1 d a i se)
    (recipient : CeremonyCommit.Checked 1 d a j re) (share : CeremonyShare.Checked 1 d a i j e)
    (wrapped : Bytes) (opener : Opener) where
  width : wrapped.size = 1665 + 32 + 16
  digest : share.body.wrappedDigest.val = sha wrapped
  opened : Bytes
  supplied : opener (request recipient i wrapped) = some opened
  valid : validOpening sender.body.commitments j opened = true

/-- Refuse an incomplete or substituted delivery before asking the opener.
    All failures are local to the recipient, with no public error oracle. -/
def verify (sender : CeremonyCommit.Checked 1 d a i se)
    (recipient : CeremonyCommit.Checked 1 d a j re) (share : CeremonyShare.Checked 1 d a i j e)
    (wrapped : Bytes) (opener : Opener) : Check (Checked sender recipient share wrapped opener) := do
  let packet ← prepare recipient share wrapped
  match supplied : opener packet.input with
  | none => throw "ceremony.share"
  | some opened =>
    if valid : validOpening sender.body.commitments j opened then
      return ⟨packet.width, packet.digest, opened, packet.exactInput ▸ supplied, valid⟩
    else throw "ceremony.share"

variable {sender : CeremonyCommit.Checked 1 d a i se}
    {recipient : CeremonyCommit.Checked 1 d a j re} {share : CeremonyShare.Checked 1 d a i j e}
    {wrapped : Bytes} {opener : Opener}

/-- The scalar supplied for this exact request satisfies the sender's
    polynomial commitment at the recipient's declared index. -/
theorem Checked.evaluation (c : Checked sender recipient share wrapped opener) :
    opener (request recipient i wrapped) = some c.opened ∧
    c.opened.size = 32 ∧ num c.opened < q ∧
    power g (num c.opened) = int4096.shareKey (sender.body.commitments.map num) j.toNat := by
  refine ⟨c.supplied, ?_⟩
  simpa [validOpening, GuardianProof.validScalar, CeremonyKeys.evaluate_eq, and_assoc] using c.valid

/-- The sender signed this direction and the digest of these wrapped bytes.
    This authenticates the digest without assuming hash injectivity. -/
theorem Checked.authenticated (c : Checked sender recipient share wrapped opener) :
    let body := { share.body with wrappedDigest := ⟨sha wrapped, Log.sha_size _⟩ }
    let msg := CeremonyShare.signingInput 1 (ElectionContext.definition d) body
    e.entry.publicFields = [.uint i, .uint j] ∧ e.entry.id.val = sha msg ∧
    Sig.Composite.VerifyFixed CeremonyShare.algorithm [] share.sender.key.pub msg
      share.body.signature.val CeremonyShare.context = true := by
  have eq : (⟨sha wrapped, Log.sha_size _⟩ : Digest) = share.body.wrappedDigest :=
    Subtype.ext c.digest.symm
  rw [eq]
  exact share.authenticated

end SafeVote.Format2.OpenedShare
