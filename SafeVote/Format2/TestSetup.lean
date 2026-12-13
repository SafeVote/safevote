import SafeVote.Format2.Recording
import SafeVote.Format2.OpenAdmission

/-! # A fresh synthetic two-guardian election

Only public signing keys and returned signatures cross this boundary.
The two polynomials, proof witnesses, placeholder transport material and
registration salts are public test values. Anyone can decrypt this exercise.
No HPKE exchange or production key ceremony is performed.

Row IDs commit to statements, not signatures. Thus even the two lock
signers and a later replacement can be requested in the first batch.
The replacement is NOT part of the initial history. -/
namespace SafeVote.Format2.TestSetup
open Profile Cbor
open ContestProof (digest)

structure Request where
  role : String
  kind : String
  message : Bytes
  context : Bytes

private structure Pending where
  kind : Token
  roles : List String
  message : Bytes
  context : Bytes
  statement : List Value
  projection : List Value

private def Pending.id (p : Pending) := digest p.message

private def Pending.requests (p : Pending) : List Request :=
  p.roles.map fun role => ⟨role,p.kind.val,p.message,p.context⟩

private def Pending.attach (p : Pending) (signatures : List Bytes) : Check (LogEntry × Bytes) := do
  let last ← match signatures with
    | [sig] => pure (Value.bytes sig)
    | [a,b] => pure (Value.array [.bytes a,.bytes b])
    | _ => throw "invalid-wire"
  require (signatures.length == p.roles.length) "invalid-wire"
  let body := Cbor.encode (.array (p.statement ++ [last]))
  return (⟨p.kind,1,true,p.id,digest body,p.projection⟩,body)

private def empty : { b : Bytes // b.size ≤ headerLimit } := ⟨.empty,by decide⟩

private def commit (hd : Digest) (i : UInt64) (coeff : List Nat) : CeremonyCommit.Body :=
  let cs := coeff.map fun x => point (power g x)
  let ws := [40 + i.toNat,50 + i.toNat]
  let transport : Bytes := ⟨Array.replicate 1665 (160 + i.toUInt8)⟩
  let c := int4096.challenge
    (GuardianProof.input hd i cs transport (ws.map fun w => point (power g w)))
  let vs := ws.zipWith (fun w a => scalar ((w + q - a*c % q) % q)) coeff
  ⟨i,cs,⟨transport,by simp [transport, ByteArray.size]⟩,scalar c,vs,.empty⟩

private def commitment (hd : Digest) (role : String) (b : CeremonyCommit.Body) : Pending :=
  ⟨.of "ceremony-commit",[role],CeremonyCommit.signingInput 1 hd b,CeremonyCommit.context,
    CeremonyCommit.statement b,CeremonyCommit.publicFields b⟩

private def share (hd : Digest) (role : String) (i j : UInt64) : Pending :=
  let b : CeremonyShare.Body := ⟨i,j,digest (ByteArray.empty.push i.toUInt8),empty⟩
  ⟨.of "ceremony-share",[role],CeremonyShare.signingInput 1 hd b,CeremonyShare.context,
    CeremonyShare.statement b,CeremonyShare.publicFields b⟩

private def finalRow (hd record : Digest) (role : String) (i : UInt64) (shareKey joint : Bytes) :
    Check Pending := do
  if widths : shareKey.size ≤ headerLimit ∧ joint.size ≤ headerLimit then
    let b : CeremonyFinal.Body := ⟨i,record,⟨shareKey,widths.1⟩,⟨joint,widths.2⟩,empty⟩
    return ⟨.of "ceremony-final",[role],CeremonyFinal.signingInput 1 hd b,CeremonyFinal.context,
      CeremonyFinal.statement b,CeremonyFinal.publicFields b⟩
  throw "suite.element"

private def ceremony (pin rollHead : Digest) : Check (List Pending × Digest) := do
  let hd := ElectionContext.definition pin
  let east := commit hd 1 [3,1]
  let west := commit hd 2 [4,2]
  let commits := [commitment hd "east-row" east,commitment hd "west-row" west]
  let shares := [share hd "east-row" 1 2,share hd "west-row" 2 1]
  let record := Ceremony.record hd (commits.map Pending.id) (shares.map Pending.id)
  let derived ← CeremonyKeys.derive 2 2 4 [east.commitments,west.commitments]
  let keys := derived.keys
  let [e,w] := keys.shareBytes | throw "ceremony.incomplete"
  let finals := [← finalRow hd record "east-record" 1 e keys.jointBytes,
    ← finalRow hd record "west-record" 2 w keys.jointBytes]
  let ch := Ceremony.ceremonyHash hd (commits.map Pending.id)
    (shares.map Pending.id) (finals.map Pending.id)
  return (commits ++ shares ++ finals, ElectionContext.election pin rollHead ch keys)

private def lockRow (pin head code : Digest) : Pending :=
  let b : ElectionLock.Body := ⟨pin,head,code,empty,empty⟩
  ⟨.of "lock",["issuer-record","reviewer-record"],
    ElectionLock.signingInput 1 (ElectionContext.definition pin) b,ElectionLock.context,
    ElectionLock.statement b,ElectionLock.publicFields b⟩

private def replacement (code handle : Digest) (oldKey newKey : Bytes) : Pending :=
  let b : RollAmendment.Body := ⟨handle,digest oldKey,digest newKey,.voidEarlier,.lost,empty,empty⟩
  ⟨.of "roll-amend",["issuer-row","reviewer-row"],
    RollAmendment.signingInput 1 code b,RollAmendment.context,
    RollAmendment.statement b,RollAmendment.publicFields b⟩

private def credential (e : Definition.Election) (key : Bytes) : Check Bytes := do
  if h : key.size = 2049 then
    let body := Credential.codec.encode ⟨.of "voter-hybrid",⟨key,h⟩⟩
    let _ ← Credential.read e.policy.allowed e.authorities.authorities (digest body) body
    return body
  throw "encoding.shape"

structure Assignment where
  handle : Digest
  style : Token

structure Roster where
  salt : Digest
  first : Assignment
  quiet : Assignment
  second : Assignment

private def registration (assignment : Assignment) (body : Bytes) : Roll.Leaf :=
  let ⟨handle,style⟩ := assignment
  let commitment := digest ("sv2/reg-commit".toUTF8.push 0 ++
    Cbor.encode (.array [.bytes handle.val,.text "test"]))
  ⟨handle,digest body,style,.of "ward",.of "voter",commitment⟩

structure Plan (caps : Definition.Caps := DefinitionTimeline.limits) where
  private mk ::
  pin : Digest
  code : Digest
  private raw : Bytes
  private definition : Definition.Checked caps .test pin raw
  private head : Bytes
  private roll : List (Bytes × Bytes)
  private ceremonyRows : List Pending
  private lock : Pending
  private change : Pending
  private newKey : Bytes
  voters : List (Bytes × Bytes)

variable {caps : Definition.Caps}

def Plan.rollPin (p : Plan caps) : Digest := digest p.head

def Plan.requests (p : Plan caps) : List Request :=
  (p.ceremonyRows ++ [p.lock,p.change]).flatMap Pending.requests

/-- Voter keys are first voter, nonvoter, second voter and replacement for
    the first voter. There are only three registrations. No key component may repeat. -/
private def prepareWith (caps : Definition.Caps) (roster : Roster) (definition : Bytes)
    (voterKeys : List Bytes) : Check (Plan caps) := do
  let [a,b,c,d] := voterKeys | throw "invalid-wire"
  require (definition.size ≤ Authorities.maxBytes) "row.oversize"
  let pin := digest definition
  let checked ← Definition.read caps .test pin definition
  let e := checked.election
  require (e.authorities.guardians.length == 2 && e.authorities.threshold == 2 &&
    e.policy.acceptance == .auto && (!caps.openBinary || !Definition.sumOnly e.contests))
    "class.unsupported"
  let west ← credential e a
  let quiet ← credential e b
  let east ← credential e c
  let next ← credential e d
  require (voterKeys.zipIdx.all fun (key,i) =>
    (voterKeys.take i).all (Credential.separate key)) "credential.type"
  let l := registration roster.first west
  let m := registration roster.quiet quiet
  let r := registration roster.second east
  let roll := [(l.encode,west),(m.encode,quiet),(r.encode,east)]
  let leaves := roll.map Prod.fst
  let root ← DefinitionReport.digest (Log.mth leaves)
  let head := Roll.Head.encode ⟨3,root,[⟨.of "ward",0,3⟩],roster.salt⟩
  let _ ← Roll.audit e.units (digest head) head leaves
  let (rows,code) ← ceremony pin (digest head)
  return ⟨pin,code,definition,checked,head,roll,rows,lockRow pin (digest head) code,
    replacement code l.handle west next,next,
    [(l.handle.val,west),(m.handle.val,quiet),(r.handle.val,east),(l.handle.val,next)]⟩

def prepare := prepareWith DefinitionTimeline.limits

/-- Use the integer open profile for a definition declaring at least one mix group. -/
def prepareOpen := prepareWith Definition.openPreviewCaps

/-- The prepared roll preserves every supplied handle and style in order,
    including the nonvoter. The first three accounts use those leaves' credentials.
    The replacement uses the first handle again and adds no registration.
    The caller must authenticate the supplied roster independently. -/
theorem prepare_issued {r : Roster} {raw : Bytes} {keys : List Bytes} {p : Plan}
    (ok : prepare r raw keys = .ok p) :
    ∃ (first quiet second : Roll.Leaf) (a b c : Bytes),
      p.roll = [(first.encode,a),(quiet.encode,b),(second.encode,c)] ∧
      [(first.handle,first.styleId),(quiet.handle,quiet.styleId),(second.handle,second.styleId)] =
        [(r.first.handle,r.first.style),(r.quiet.handle,r.quiet.style),(r.second.handle,r.second.style)] ∧
      p.voters = [(first.handle.val,a),(quiet.handle.val,b),(second.handle.val,c),
        (first.handle.val,p.newKey)] := by
  unfold prepare prepareWith at ok
  split at ok
  · repeat obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    cases Checked.pure_ok.mp ok
    exact ⟨_,_,_,_,_,_,rfl,rfl,rfl⟩
  · contradiction

private def widths (sigs : List Bytes) : Check Unit := do
  require ((sigs.take 11).length == 10 && sigs.map ByteArray.size ==
    [3405,3405,3405,3405,19629,19629,19629,19629,3405,3405]) "encoding.shape"

/-- The separately signed replacement may be appended later through
    the normal reissue operation. Its log position is not signed. -/
def reissue (p : Plan caps) (signatures : List Bytes) : Check Bytes := do
  widths signatures
  let (entry,body) ← p.change.attach (signatures.drop 8)
  let _ ← RollAmendment.verify 1 p.code p.definition.election.authorities.rowKeys
    ⟨7,entry,body,p.newKey⟩
  return body

private def assemble (p : Plan caps) (signatures : List Bytes) : Check AdmissionWire.Input := do
  let _ ← reissue p signatures
  let ceremonyPairs ← (p.ceremonyRows.zip (signatures.take 6)).mapM
    fun (row,sig) => row.attach [sig]
  let (entry,lock) ← p.lock.attach ((signatures.drop 6).take 2)
  let entries := (ceremonyPairs.map fun pair => LogEntry.codec.encode pair.1) ++
    [LogEntry.codec.encode entry]
  let bodies := ceremonyPairs.map Prod.snd
  let rules : DefinitionWire.Input := ⟨p.raw,p.head,lock,.empty,[],entries,bodies,[]⟩
  return ⟨rules,entries.map (fun b => ⟨b,none⟩),p.roll,[]⟩

private def proposal (p : Plan caps) (x : AdmissionWire.Input) : Check Bytes := do
  let entries := x.rules.entries
  let origin := p.definition.election.authorities.trust.origin
  let some text := Log.printCheckpoint ⟨origin,entries.length,Log.mth entries,[]⟩
    | throw "log.checkpoint"
  return text

/-- Verify the entire signed ceremony and both lock signatures before
    asking intake and witness signers to attest the seven-entry prefix. -/
def checkpoint (p : Plan caps) (signatures : List Bytes) : Check Bytes := do
  let x ← assemble p signatures
  let replay ← Ceremony.replay p.definition ⟨6,4⟩ x.rows x.rules.ceremony
  let [raw] := x.rules.entries.drop replay.entries.length | throw "lock.order"
  let entry ← LogEntry.decode ⟨16,Log.maxEntryBytes⟩ raw
  let h : BallotContext.History :=
    ⟨p.pin,digest p.head,replay.digest,replay.keys,[],by decide⟩
  let _ ← ElectionLock.verify 1 h p.code p.definition.election.authorities.recordKeys
    ⟨entry,x.rules.lock⟩
  proposal p x

/-- Match the exact proposed checkpoint text, including its origin and
    empty extension set. Re-read and authenticate the actual SVA1 bytes. -/
private def finishWith {α : AdmissionWire.Input → Type}
    (verify : (x : AdmissionWire.Input) → Check (α x))
    (p : Plan caps) (signatures : List Bytes) (note : Bytes) : Check Bytes := do
  let some signed := Log.readNote note | throw "log.checkpoint"
  let x ← assemble p signatures
  require (signed.text == (← proposal p x)) "log.checkpoint"
  let packet := Recording.encode {x with rules := {x.rules with note}}
  let parsed ← AdmissionWire.read packet
  let _ ← verify parsed
  return packet

def finish (p : Plan) := finishWith (fun x => AdmissionReport.verify .test p.pin p.code x) p

def finishOpen (p : Plan Definition.openPreviewCaps) :=
  finishWith (OpenAdmission.check p.pin p.code) p

private theorem finishWith_verified {α : AdmissionWire.Input → Type}
    {verify : (x : AdmissionWire.Input) → Check (α x)} {p : Plan caps}
    {signatures : List Bytes} {note packet : Bytes}
    (ok : finishWith verify p signatures note = .ok packet) :
    ∃ x, AdmissionWire.read packet = .ok x ∧ ∃ audit, verify x = .ok audit := by
  unfold finishWith at ok
  cases hn : Log.readNote note with
  | none => simp [hn, throw] at ok
  | some signed =>
    simp only [hn, bind, Except.bind, pure, Except.pure] at ok
    split at ok
    · contradiction
    · split at ok
      · contradiction
      · split at ok
        · contradiction
        · split at ok
          · contradiction
          · rename_i parsed read
            split at ok
            · contradiction
            · rename_i audit replay
              cases ok
              exact ⟨parsed,read,audit,replay⟩

theorem finish_verified {p : Plan} {signatures : List Bytes} {note packet : Bytes}
    (ok : finish p signatures note = .ok packet) :
    ∃ x, AdmissionWire.read packet = .ok x ∧
      ∃ audit, AdmissionReport.verify .test p.pin p.code x = .ok audit :=
  finishWith_verified ok

theorem finishOpen_verified {p : Plan Definition.openPreviewCaps} {signatures : List Bytes}
    {note packet : Bytes} (ok : finishOpen p signatures note = .ok packet) :
    ∃ x, AdmissionWire.read packet = .ok x ∧
      ∃ audit, OpenAdmission.check p.pin p.code x = .ok audit :=
  finishWith_verified ok

end SafeVote.Format2.TestSetup
