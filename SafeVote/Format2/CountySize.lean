import SafeVote.Format2.OpenSizeBound
import SafeVote.Format2.AuditReference

/-! Minimum retained admission evidence for the county rehearsal. Its roll
contains initial hybrid credentials; each voter casts once with that credential,
in the four-mark contest with one nonempty write-in allocation. -/
namespace SafeVote.Format2.CountySize
open Cbor Profile

private theorem field_floor {fields : List Value} {b : Bytes} (h : .bytes b ∈ fields) :
    b.size ≤ (encode (.array fields)).size := by
  have le := Cbor.size_encode_le h
  rw [Cbor.encode_bytes, ByteArray.size_append] at le
  rw [Cbor.encode_array, ByteArray.size_append]
  omega

/-- Raw credential bodies include the entire 2,049-byte composite public key. -/
theorem credential_floor {allowed authorities expected raw key}
    (read : Credential.read allowed authorities expected raw = .ok key) : 2049 ≤ raw.size := by
  rw [(Credential.read_ok read).2.1]
  change 2049 ≤ (encode (Credential.codec.enc key)).size
  rw [Credential.fields]
  exact Nat.le_trans (Nat.le_of_eq key.pub.property.symm) (field_floor (by simp))

/-- The county shape and the attachment digest are premises about the admitted
part. The size follows from its canonical checked encoding. -/
def CountyPart (raw : Bytes) : Prop :=
  ∃ (shape : ContestShape) (digest : Digest) (name : Token) (marks chunks : List Cipher)
    (proofs : List (Response × Response)) (limit : Response × Response) (layout : WriteInChunks.Layout),
    marks.length = 4 ∧ proofs.length = 4 ∧ 0 < layout.maxBytes ∧ chunks.length = layout.width ∧
    BallotPart.bind shape digest raw = .ok (OpenSizeBound.part name.val marks chunks proofs limit)

private theorem part_floor {raw : Bytes} (p : CountyPart raw) : 5858 ≤ raw.size := by
  obtain ⟨shape,digest,name,marks,chunks,proofs,limit,layout,hm,hp,positive,width,ok⟩ := p
  exact OpenSizeBound.bound_part_floor name marks chunks proofs limit hm hp layout positive width ok

/-- The initial-ID condition selects the signature check for the hybrid
credential. A later platform replacement has a different wire size. -/
def InitialBallot (b : LockedLog.Earlier) : Prop :=
  ∃ (s : DraftBallot.Snapshot) (policy : SignedBallot.Policy) (budget : ContestRandomness.Budget)
    (entry : LogEntry) (checked : SignedBallot.Checked s policy budget ⟨b.credential,entry,b.header,b.parts⟩),
    checked.originOK checked.header.credentialId = true ∧ ∃ part ∈ b.parts, CountyPart part

private theorem size_mem {bs : List Bytes} {b : Bytes} (h : b ∈ bs) :
    b.size ≤ (bs.map ByteArray.size).sum := by
  induction bs with
  | nil => contradiction
  | cons x xs ih =>
    simp only [List.map_cons, List.sum_cons]
    rcases List.mem_cons.mp h with rfl | tail
    · omega
    · have := ih tail; omega

/-- The fixed signature, encoded credential and four-mark contest attachment
are three distinct wire fields in the signed submission. -/
theorem ballot_floor {b : LockedLog.Earlier} (initial : InitialBallot b) :
    11312 ≤ b.credential.size + b.header.size + (b.parts.map ByteArray.size).sum := by
  obtain ⟨s,policy,budget,entry,checked,origin,part,inside,county⟩ := initial
  obtain ⟨key,read,_⟩ := checked.initial_hybrid origin
  have cred := credential_floor read
  have sig := (checked.tracker read).2.1
  have header : checked.header.signature.val.size ≤ b.header.size := by
    obtain ⟨_,_,_,_,eq,_,_,_⟩ := BallotHeader.bind_ok checked.bound
    change b.header = BallotHeader.codec.encode checked.header at eq
    calc
      _ ≤ (BallotHeader.codec.encode checked.header).size := by
        change _ ≤ (encode (BallotHeader.codec.enc checked.header)).size
        rw [BallotHeader.body_is_statement_and_signature]
        apply field_floor
        simp
      _ = _ := congrArg ByteArray.size eq.symm
  have parts := Nat.le_trans (part_floor county) (size_mem inside)
  change 2049 ≤ b.credential.size at cred
  omega

/-- Count only the roll credential in each roll pair and the submitted
credential, header and part bytes per ballot. Framing, leaves and other
election evidence can only increase the total. -/
def retained (x : Audit.Input) : Nat :=
  (x.roll.map (fun p => p.2.size)).sum +
  (x.ballots.map (fun b => b.credential.size + b.header.size + (b.parts.map ByteArray.size).sum)).sum

private theorem list_floor (xs : List α) (f : α → Nat) (n : Nat) (each : ∀ x ∈ xs, n ≤ f x) :
    xs.length * n ≤ (xs.map f).sum := by
  induction xs with
  | nil => simp
  | cons x xs ih =>
    have a := each x (by simp)
    have b := ih (fun y h => each y (by simp [h]))
    simp only [List.map_cons,List.sum_cons,List.length_cons,Nat.succ_mul]
    omega

theorem retained_floor {config styles} (x : Audit.Input)
    (roster : Audit.AccountIndex config styles x.roll)
    (voters : x.roll.length = 48898) (casts : x.ballots.length = 48898)
    (initial : ∀ b ∈ x.ballots, InitialBallot b) : 653326178 ≤ retained x := by
  have roll := list_floor x.roll (fun p => p.2.size) 2049 (by
    intro pair present
    rw [← roster.ordered] at present
    obtain ⟨r,_,rfl⟩ := List.mem_map.mp present
    exact credential_floor r.initial)
  have signed := list_floor x.ballots
    (fun b => b.credential.size + b.header.size + (b.parts.map ByteArray.size).sum)
    11312 (fun b h => ballot_floor (initial b h))
  rw [voters] at roll
  rw [casts] at signed
  unfold retained
  omega

theorem exceeds_old_limits {config styles} (x : Audit.Input)
    (roster : Audit.AccountIndex config styles x.roll)
    (voters : x.roll.length = 48898) (casts : x.ballots.length = 48898)
    (initial : ∀ b ∈ x.ballots, InitialBallot b) :
    512 * 1024 * 1024 < retained x ∧ 544 * 1024 * 1024 < retained x := by
  have := retained_floor x roster voters casts initial
  omega

end SafeVote.Format2.CountySize
