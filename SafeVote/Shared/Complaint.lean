import SafeVote.Cbor
import SafeVote.Profile.Crypto

/-! Research model of a public complaint about one commitment-share envelope.
    A recipient gets two fresh, dedicated seeds for each allowed attempt.
    Disclosure reveals this envelope's opening to everyone. -/
namespace SafeVote.Shared.Complaint
open SafeVote

abbrev Bytes := ByteArray
def digest (b : Bytes) : Bytes := Profile.sha b

structure Context where
  election : Bytes
  /-- Digest of the individual roll entry. -/
  roll : Bytes
  attempt : UInt64
  guardian : UInt64
  deriving DecidableEq, BEq

structure Pair where
  kem : Bytes
  ecdh : Bytes
  deriving DecidableEq, BEq

structure Slot where
  scope : Context
  publicKeys : Pair
  seedPins : Pair
  deriving DecidableEq, BEq

structure Statement where
  scope : Context
  slotDigest : Bytes
  envelopeDigest : Bytes
  /-- The original public statement against which this share must be checked. -/
  shareStatement : Bytes
  deriving DecidableEq

structure Pins where
  scope : Context
  registrar : Bytes
  voter : Bytes
  registryDigest : Bytes
  statementDigest : Bytes
  guardianKey : Bytes

structure Evidence where
  roster : List Slot
  registrySignature : Bytes
  statement : Statement
  statementSignature : Bytes
  seeds : Pair
  envelope : Bytes
  complaintSignature : Bytes

/-- Key generation returns (public key, secret key). Hybrid opening uses both
    shared secrets and authenticated context. ML-KEM's implicit rejection
    returns a secret as usual. No ciphertext-validity bit enters the verdict. -/
structure Ops where
  verify : Bytes → Bytes → Bytes → Bool
  kemKeygen : Bytes → Bytes × Bytes
  ecdhKeygen : Bytes → Bytes × Bytes
  splitEnvelope : Bytes → Option (Bytes × Bytes × Bytes)
  decapsulate : Bytes → Bytes → Bytes
  ecdh : Bytes → Bytes → Option Bytes
  authenticate : Context → Bytes → Bytes → Bytes → Option Bytes
  validShare : Context → Bytes → Bytes → Bool

private def tagged (label : String) (fields : List Cbor.Value) : Bytes :=
  (("sv2/shared/" ++ label).toUTF8.push 0) ++ Cbor.encode (.array fields)

private def contextValue (c : Context) : Cbor.Value :=
  .array [.bytes c.election, .bytes c.roll, .uint c.attempt, .uint c.guardian]

private def slotValue (s : Slot) : Cbor.Value :=
  .array [contextValue s.scope, .bytes s.publicKeys.kem, .bytes s.publicKeys.ecdh,
    .bytes s.seedPins.kem, .bytes s.seedPins.ecdh]

/-- Each digest commits to the entire dedicated seed, including ML-KEM's
    independent rejection secret. Hiding assumes independently generated
    high-entropy seeds and the security of the hash. -/
def seedPins (c : Context) (seeds : Pair) : Pair :=
  ⟨digest (tagged "kem-seed" [contextValue c, .bytes seeds.kem]),
   digest (tagged "ecdh-seed" [contextValue c, .bytes seeds.ecdh])⟩

def slotFor (o : Ops) (c : Context) (seeds : Pair) : Slot :=
  ⟨c, ⟨(o.kemKeygen seeds.kem).1, (o.ecdhKeygen seeds.ecdh).1⟩, seedPins c seeds⟩

def registryMessage (roster : List Slot) : Bytes := tagged "recipient-roster" (roster.map slotValue)
def slotDigest (s : Slot) : Bytes := digest (tagged "recipient-slot" [slotValue s])
def envelopeDigest (raw : Bytes) : Bytes := digest raw

def statementMessage (s : Statement) : Bytes :=
  tagged "share-envelope" [contextValue s.scope, .bytes s.slotDigest, .bytes s.envelopeDigest,
    .bytes s.shareStatement]

def complaintMessage (s : Statement) : Bytes :=
  tagged "bad-share-complaint" [.bytes (digest (statementMessage s))]

inductive Verdict where
  | unauthenticated | falseComplaint | badShare | openingFailed
  deriving DecidableEq, Repr

/-- The recipient and the public auditor use exactly this opening function,
    including on malformed input. Plaintext and shared secrets stay local. -/
def openedShare (o : Ops) (s : Statement) (seeds : Pair) (raw : Bytes) : Option Bytes := do
  let (kem,peer,body) ← o.splitEnvelope raw
  let ks := o.decapsulate (o.kemKeygen seeds.kem).2 kem
  let es ← o.ecdh (o.ecdhKeygen seeds.ecdh).2 peer
  o.authenticate s.scope ks es body

def recipient (o : Ops) (s : Statement) (seeds : Pair) (raw : Bytes) : Verdict :=
  match openedShare o s seeds raw with
  | none => .openingFailed
  | some share => if o.validShare s.scope s.shareStatement share then .falseComplaint else .badShare

/-- Resolve exactly one row for the pinned slot in the authenticated roster. -/
def lookup (scope : Context) (roster : List Slot) : Option Slot :=
  match roster.filter (fun s => decide (s.scope = scope)) with
  | [s] => some s
  | _ => none

/-- This slot's two public keys are each exclusive to its context. The
    surrounding protocol must pin a complete roster for the exposure scope,
    including consumed attempts and replacement ballots. -/
def isolated (s : Slot) (roster : List Slot) : Bool :=
  roster.all fun other => decide (other.scope = s.scope ∨
    (other.publicKeys.kem ≠ s.publicKeys.kem ∧ other.publicKeys.ecdh ≠ s.publicKeys.ecdh))

theorem isolated_keys {s roster} (ok : isolated s roster = true) {other : Slot}
    (member : other ∈ roster) (diff : other.scope ≠ s.scope) :
    other.publicKeys.kem ≠ s.publicKeys.kem ∧ other.publicKeys.ecdh ≠ s.publicKeys.ecdh := by
  exact (of_decide_eq_true (List.all_eq_true.mp ok other member)).resolve_left diff

def signatures (o : Ops) (p : Pins) (e : Evidence) : Bool :=
  let roster := registryMessage e.roster
  let statement := statementMessage e.statement
  digest roster == p.registryDigest && digest statement == p.statementDigest &&
    o.verify p.registrar roster e.registrySignature && o.verify p.voter statement e.statementSignature &&
    o.verify p.guardianKey (complaintMessage e.statement) e.complaintSignature

def check (o : Ops) (p : Pins) (e : Evidence) : Verdict :=
  if p.scope.election.size != 32 || p.scope.roll.size != 32 ||
      e.seeds.kem.size != 64 || e.seeds.ecdh.size != 48 || !signatures o p e then .unauthenticated
  else
    let s := slotFor o p.scope e.seeds
    if lookup p.scope e.roster = some s ∧ envelopeDigest e.envelope = e.statement.envelopeDigest ∧
        e.statement.scope = p.scope ∧ e.statement.slotDigest = slotDigest s ∧
        s.publicKeys.kem.size = 1568 ∧ s.publicKeys.ecdh.size = 49 ∧ isolated s e.roster = true then
      recipient o e.statement e.seeds e.envelope
    else .unauthenticated

/-- Exact checked inputs, including which of the guardian's signed claims was
    replayed. An authenticated complaint can yield any of the three opening
    verdicts. A bad envelope never authenticates the evidence by itself. -/
theorem checked {o p e} (accepted : check o p e ≠ .unauthenticated) :
    let s := slotFor o p.scope e.seeds
    signatures o p e = true ∧ lookup p.scope e.roster = some s ∧
    envelopeDigest e.envelope = e.statement.envelopeDigest ∧ e.statement.scope = p.scope ∧
    e.statement.slotDigest = slotDigest s ∧ isolated s e.roster = true ∧
    check o p e = recipient o e.statement e.seeds e.envelope := by
  unfold check at accepted ⊢
  dsimp only
  split
  · rename_i bad
    simp [bad] at accepted
  · rename_i size
    split
    · rename_i bound
      have sig := Bool.or_eq_false_iff.mp (Bool.eq_false_iff.mpr size)
      exact ⟨by simpa using sig.2, bound.1, bound.2.1, bound.2.2.1, bound.2.2.2.1,
        bound.2.2.2.2.2.2, rfl⟩
    · rename_i bad
      simp [size, bad] at accepted

private theorem pair_eq {x y : Pair} (a : x.kem = y.kem) (b : x.ecdh = y.ecdh) : x = y := by
  cases x; cases y; simp_all

/-- Local second-preimage assumptions refer only to the actual and presented
    seeds and archive bytes. No uniqueness of a private key given its public
    key is assumed. The recipient uses the authenticated statement. -/
theorem disclosed_inputs {o p e} (accepted : check o p e ≠ .unauthenticated)
    (actual : Pair) (archived : Bytes)
    (enrolled : lookup p.scope e.roster = some (slotFor o p.scope actual))
    (archivePin : envelopeDigest archived = e.statement.envelopeDigest)
    (kemBinding : (seedPins p.scope e.seeds).kem = (seedPins p.scope actual).kem →
      e.seeds.kem = actual.kem)
    (ecdhBinding : (seedPins p.scope e.seeds).ecdh = (seedPins p.scope actual).ecdh →
      e.seeds.ecdh = actual.ecdh)
    (archiveBinding : envelopeDigest e.envelope = envelopeDigest archived → e.envelope = archived) :
    e.seeds = actual ∧ e.envelope = archived := by
  have acceptedInputs := checked accepted
  have observed : some (slotFor o p.scope e.seeds) = some (slotFor o p.scope actual) :=
    acceptedInputs.2.1.symm.trans enrolled
  have sameSlot : slotFor o p.scope e.seeds = slotFor o p.scope actual := Option.some.inj observed
  have pins : (slotFor o p.scope e.seeds).seedPins = (slotFor o p.scope actual).seedPins :=
    congrArg Slot.seedPins sameSlot
  change seedPins p.scope e.seeds = seedPins p.scope actual at pins
  exact ⟨pair_eq (kemBinding (congrArg Pair.kem pins)) (ecdhBinding (congrArg Pair.ecdh pins)),
    archiveBinding (acceptedInputs.2.2.1.trans archivePin.symm)⟩

/-- Public opening recovers the recipient's exact share bytes or the same
    opening failure, including for an invalid encapsulation. -/
theorem matches_opening {o p e} (accepted : check o p e ≠ .unauthenticated)
    (actual : Pair) (archived : Bytes)
    (enrolled : lookup p.scope e.roster = some (slotFor o p.scope actual))
    (archivePin : envelopeDigest archived = e.statement.envelopeDigest)
    (kemBinding : (seedPins p.scope e.seeds).kem = (seedPins p.scope actual).kem →
      e.seeds.kem = actual.kem)
    (ecdhBinding : (seedPins p.scope e.seeds).ecdh = (seedPins p.scope actual).ecdh →
      e.seeds.ecdh = actual.ecdh)
    (archiveBinding : envelopeDigest e.envelope = envelopeDigest archived → e.envelope = archived) :
    openedShare o e.statement e.seeds e.envelope = openedShare o e.statement actual archived := by
  obtain ⟨seeds,raw⟩ := disclosed_inputs accepted actual archived enrolled archivePin
    kemBinding ecdhBinding archiveBinding
  rw [seeds,raw]

theorem matches_recipient {o p e} (accepted : check o p e ≠ .unauthenticated)
    (actual : Pair) (archived : Bytes)
    (enrolled : lookup p.scope e.roster = some (slotFor o p.scope actual))
    (archivePin : envelopeDigest archived = e.statement.envelopeDigest)
    (kemBinding : (seedPins p.scope e.seeds).kem = (seedPins p.scope actual).kem →
      e.seeds.kem = actual.kem)
    (ecdhBinding : (seedPins p.scope e.seeds).ecdh = (seedPins p.scope actual).ecdh →
      e.seeds.ecdh = actual.ecdh)
    (archiveBinding : envelopeDigest e.envelope = envelopeDigest archived → e.envelope = archived) :
    check o p e = recipient o e.statement actual archived := by
  obtain ⟨seeds,raw⟩ := disclosed_inputs accepted actual archived enrolled archivePin
    kemBinding ecdhBinding archiveBinding
  exact (checked accepted).2.2.2.2.2.2.trans (by rw [seeds,raw])

/-- Entries can have different numbers of authorized casting attempts. -/
def keyPairsPerGuardian (attempts : List Nat) : Nat := attempts.sum
def keyPairsOverall (attempts : List Nat) (guardians : Nat) : Nat := guardians * attempts.sum

theorem key_counts (voters attempts guardians : Nat) :
    keyPairsPerGuardian (List.replicate voters attempts) = voters * attempts ∧
    keyPairsOverall (List.replicate voters attempts) guardians = guardians * (voters * attempts) := by
  simp [keyPairsPerGuardian, keyPairsOverall, List.sum_replicate_nat]

/-- Each attempt consumes one ML-KEM key pair and one P-384 key pair at
    each guardian. These numbers count component key pairs across both families. -/
theorem component_counts (voters attempts guardians : Nat) :
    2 * keyPairsPerGuardian (List.replicate voters attempts) = 2 * (voters * attempts) ∧
    2 * keyPairsOverall (List.replicate voters attempts) guardians =
      2 * (guardians * (voters * attempts)) := by
  rw [(key_counts voters attempts guardians).1, (key_counts voters attempts guardians).2]
  exact ⟨rfl,rfl⟩

end SafeVote.Shared.Complaint
