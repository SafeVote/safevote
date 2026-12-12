import SafeVote.Format2.ChallengeCount
import SafeVote.Format2.RecountSound

/-! The target of a binary selection or guardian share challenge is fixed by
    its wire bytes in one election. This includes bytes an adversary queries
    before presenting any proof to a verifier. -/
namespace SafeVote.Format2.ChallengeCount
open Profile Cbor

private theorem separate (s : SumShares.Scope) (k f u : Bytes) (a : Cipher)
    (b : Digest) (c : Cbor.Token) (j : UInt64) (ct : Cipher) (cs : List Bytes) :
    s.input k a f u ≠ (ContestProof.Scope.mk b c (.selection j)).input ct 1 cs := by
  intro eq
  have h := congrArg (fun bs : Bytes => bs.extract 0 6) eq
  simp only [SumShares.Scope.input, ContestProof.Scope.input, ContestProof.Scope.prefix,
    ByteArray.extract_append, Nat.zero_sub] at h
  have share : 6 - ("sv2/share".toUTF8.push 0).size = 0 := by decide
  have selection : 6 - ("sv2/selection".toUTF8.push 0).size = 0 := by decide
  simp only [share, selection, ByteArray.extract_same, ByteArray.append_empty] at h
  exact absurd h (by decide)

/-- The digest and the prover's responses do not enter this relation. The
    authenticated joint key is fixed across this experiment. -/
inductive WireTarget (key : Nat) : Bytes → Nat → Prop where
  | guardian (s : SumShares.Scope) (k f u : Bytes) (ct : Cipher)
      (group : int4096.InGroup ct) (size : (Cbor.encode (s.fields k ct f u)).size < 2^64) :
      WireTarget key (s.input k ct f u) (int4096.forcedChallenge g ct.a (num k) (num f) u)
  | selection (b : Digest) (c : Cbor.Token) (j : UInt64) (ct : Cipher) (u : List Bytes)
      (group : int4096.InGroup ct)
      (size : (Cbor.encode ((ContestProof.Scope.mk b c (.selection j)).fields ct 1 u)).size < 2^64) :
      WireTarget key ((ContestProof.Scope.mk b c (.selection j)).input ct 1 u)
        (int4096.forcedLimit key ct u)

theorem WireTarget.unique {key : Nat} {x : Bytes} {a b : Nat}
    (first : WireTarget key x a) (second : WireTarget key x b) : a = b := by
  generalize xa : x = y at second
  cases first with
  | guardian s k f u ct h sz =>
    cases second with
    | guardian t l e v dt h' => exact guardian_target_of_repeat h h' sz xa
    | selection => exact (separate _ _ _ _ _ _ _ _ _ _ xa).elim
  | selection b c j ct u h sz =>
    cases second with
    | guardian => exact (separate _ _ _ _ _ _ _ _ _ _ xa.symm).elim
    | selection b' c' j' ct' u' h' =>
      exact selection_target_of_repeat key ⟨(member_iff.mp h.1).2.1, (member_iff.mp h.2).2.1⟩
        ⟨(member_iff.mp h'.1).2.1, (member_iff.mp h'.2).2.1⟩ sz xa

open Classical in
/-- Fix a residue for *every* byte string before any digest is drawn.
    Unrelated hashes cannot gain a target through a later reinterpretation. -/
noncomputable def wireTarget (key : Nat) (x : Bytes) : Fin q :=
  ⟨if h : ∃ c, WireTarget key x c then h.choose % q else 0, by
    split <;> first | exact Nat.mod_lt _ q_pos | exact q_pos⟩

theorem wireTarget_eq {key c : Nat} {x : Bytes} (w : WireTarget key x c) (small : c < q) :
    (wireTarget key x).val = c := by
  have h : ∃ a, WireTarget key x a := ⟨c,w⟩
  simp only [wireTarget, dite_eq_left h, h.choose_spec.unique w, Nat.mod_eq_of_lt small]

private theorem encoded_guardian_size (s : SumShares.Scope) (k f u : Bytes) (ct : Cipher)
    (hk : k.size = 512) (hf : f.size = 512) (hu : u.size = 1024) :
    (encode (s.fields k ct f u)).size < 2^64 := by
  have token := token_bound s.contest
  have sum : (encode (.text "sum")).size = 4 := by decide
  simp only [SumShares.Scope.fields, ContestProof.commitment, ContestProof.ciphertext, ContestProof.pair,
    encode_array, encodeAll_cons, encodeAll_nil, encode_bytes, encode_uint, ByteArray.size_append,
    ByteArray.size_empty, List.length_cons, List.length_nil, Nat.reduceAdd, ByteArray.size_extract,
    point, fixed_size, hk, hf, hu, s.code.property, s.root.property,
    show min 512 1024 = 512 from rfl, show min 1024 1024 = 1024 from rfl, Nat.reduceSub]
  grind only [head_bound]

private theorem encoded_selection_size (b : Digest) (c : Token) (j : UInt64) (ct : Cipher)
    (u : List Bytes) (count : u.length = 2) (width : ∀ v ∈ u, v.size = 1024) :
    (encode ((ContestProof.Scope.mk b c (.selection j)).fields ct 1 u)).size < 2^64 := by
  obtain ⟨x,y,rfl⟩ : ∃ x y, u = [x,y] := by
    cases u with
    | nil => simp at count
    | cons x xs =>
      cases xs with
      | nil => simp at count
      | cons y ys => exact ⟨x, y, by simp_all⟩
  have hx := width x (by simp)
  have hy := width y (by simp)
  have token := token_bound c
  simp only [ContestProof.Scope.fields, ContestProof.Scope.statement, ContestProof.commitment, ContestProof.ciphertext, ContestProof.pair,
    List.cons_append, List.nil_append, List.map_cons, List.map_nil, encode_array, encodeAll_cons,
    encodeAll_nil, encode_bytes, encode_uint, ByteArray.size_append, ByteArray.size_empty,
    List.length_cons, List.length_nil, Nat.reduceAdd, ByteArray.size_extract, point, fixed_size,
    hx, hy, b.property, show min 512 1024 = 512 from rfl, show min 1024 1024 = 1024 from rfl, Nat.reduceSub]
  grind only [head_bound]

/-- Byte strings requested by this guardian and column, independent of
    whether the factor is honest or whether its proof passes. -/
def GuardianInput (code root : Digest) (contest : Token) (gi j : Nat)
    (keys : ElectionContext.Keys) (shares : List SumShares.Share) (ct : Cipher) (x : Bytes) : Prop :=
  ∃ i : Nat, ∃ share key f,
    shares[i]? = some share ∧ share.2[j]? = some f ∧
    keys.shareBytes[share.1.toNat - 1]? = some key ∧
    x = (SumShares.Scope.mk code root contest gi.toUInt64 j.toUInt64 share.1).input key ct f.1
      (int4096.commitments g ct.a (num key) (num f.1) (SumShares.response f))

/-- A selection query reconstructed from the signed part at its original
    ballot binding and column, including the response array in that part. -/
def SelectionInput (key : Nat) (ballot : Digest) (contest : Token) (raw : Bytes) (j : Nat)
    (ct : Cipher) (x : Bytes) : Prop :=
  ∃ columns proofs limits text col proof rs,
    raw = encode (.array [.text contest.val, .array columns, .array proofs, .array limits, text]) ∧
    columns[j]? = some col ∧ ContestProof.readColumn col = .ok ct ∧
    proofs[j]? = some proof ∧ ContestProof.readProof proof = .ok rs ∧
    x = (ContestProof.Scope.mk ballot contest (.selection j.toUInt64)).input ct 1
      (int4096.branchCommits key ct.a ct.b rs)

def WireHit (key : Nat) (x : Bytes) : Prop := num (sha x) % q = (wireTarget key x).val

theorem guardian_wire_hit {code root : Digest} {contest : Token} {gi j : Nat}
    {keys : ElectionContext.Keys} {shares : List SumShares.Share} {ct : Cipher}
    (group : int4096.InGroup ct)
    (forced : SumShares.ForcedFactor code root contest gi j keys shares ct) :
    ∃ x, GuardianInput code root contest gi j keys shares ct x ∧ WireHit keys.joint x := by
  obtain ⟨i, share, k, f, slot, cell, _, _, _, _, keyAt, valid, _, _, forced⟩ := forced
  let s : SumShares.Scope := ⟨code, root, contest, gi.toUInt64, j.toUInt64, share.1⟩
  let u := int4096.commitments g ct.a (num k) (num f.1) (SumShares.response f)
  have hk := (keys.valid k (List.mem_of_getElem? keyAt)).1
  have hf : f.1.size = 512 := by
    simp only [SumShares.valid, Bool.and_eq_true, beq_iff_eq] at valid
    exact valid.1.1.1.1
  have hu : u.size = 1024 := int4096_laws.commitments_size ..
  have w := WireTarget.guardian (key := keys.joint) s k f.1 u ct group (encoded_guardian_size s k f.1 u ct hk hf hu)
  have eq : num (sha (s.input k ct f.1 u)) % q = int4096.forcedChallenge g ct.a (num k) (num f.1) u := forced
  exact ⟨_, ⟨i, share, k, f, slot, cell, keyAt, rfl⟩, eq.trans (wireTarget_eq w (eq ▸ Nat.mod_lt _ q_pos)).symm⟩

theorem selection_wire_hit {key j : Nat} {b : Digest} {c : Token} {raw : Bytes} {ct : Cipher}
    (forced : ContestProof.ForcedSelection key b c raw j ct) :
    ∃ x, SelectionInput key b c raw j ct x ∧ WireHit key x := by
  obtain ⟨cols, proofs, limits, text, col, proof, rs, rawEq, colAt, read, proofAt, parsed, _, len, _, _, _, forced⟩ := forced
  let s : ContestProof.Scope := ⟨b,c,.selection j.toUInt64⟩
  let u := int4096.branchCommits key ct.a ct.b rs
  have size := encoded_selection_size b c j.toUInt64 ct u
    ((int4096.branchCommits_length ..).trans len) (int4096_laws.branchCommits_size key ct.a ct.b rs)
  have w := WireTarget.selection (key := key) b c j.toUInt64 ct u (ContestProof.member_column read) size
  have eq : num (sha (s.input ct 1 u)) % q = int4096.forcedLimit key ct u := forced
  exact ⟨_, ⟨cols, proofs, limits, text, col, proof, rs, rawEq, colAt, read, proofAt, parsed, rfl⟩,
    eq.trans (wireTarget_eq w (eq ▸ Nat.mod_lt _ q_pos)).symm⟩

/-- Openings of the other ballots witness the exact reported integer sum
    with the reviewed bit in its original position. -/
def CorrectTotal (key ballots : Nat) (matrix : List (List Cipher)) (i j n bit : Nat) : Prop :=
  ∃ before after : List (Nat × Nat),
    (matrix.take i).filterMap (·[j]?) = (before.map fun x => int4096.lifted key x.1 x.2) ∧
    (matrix.drop (i + 1)).filterMap (·[j]?) = (after.map fun x => int4096.lifted key x.1 x.2) ∧
    (∀ x ∈ before, x.2 < 2) ∧ (∀ x ∈ after, x.2 < 2) ∧
    before.length + 1 + after.length = ballots ∧
    n = (before.map Prod.snd).sum + bit + (after.map Prod.snd).sum ∧ n ≤ ballots ∧ ballots < q

namespace Ordinary
variable {caps : Definition.Caps} {mode : Definition.Mode} {pin code : Digest}
  {raw : Bytes} {d : Definition.Checked caps mode pin raw} {base : Lifecycle.Input}
  {v : Lifecycle.Checked d code base} {log : TallyLog.Input} {t : Tally.Checked v log}
  {ri gi i j n bit : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

/-- All eligible query bytes for this signed column, whether their target
    is hit or missed. A selection belongs to its signed header and part. -/
def Uses (e : Tally.GroupEvidence t ri gi out reported) (j : Nat) (x : Bytes) : Prop :=
  GuardianInput (Tally.parameters v).code (Tally.parameters v).canvassRoot out.contest gi j
    v.admitted.result.keys e.shares (int4096.product (e.matrix.filterMap (·[j]?))) x ∨
  ∃ k : Nat, ∃ c : SumInput.Contribution, ∃ entry item h row ct,
    (e.verified.grouped.inputs.filter (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
    e.matrix[k]? = some row ∧ row[j]? = some ct ∧
    (log.entries base)[c.ballot.position]? = some (LogEntry.codec.encode entry) ∧
    base.snapshot.ballots[Audit.headerIndex base.snapshot.rows c.ballot.position]? = some item ∧
    BallotHeader.bind 1 code entry item.header = .ok h ∧
    SelectionInput v.admitted.result.keys.joint (BallotHeader.binding code h).digest out.contest c.part j ct x

private theorem wire_of_failure (e : Tally.GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (failure : SumShares.ForcedFactor (Tally.parameters v).code (Tally.parameters v).canvassRoot
      out.contest gi j v.admitted.result.keys e.shares (int4096.product (e.matrix.filterMap (·[j]?))) ∨
      ∃ k row ct, e.matrix[k]? = some row ∧ row[j]? = some ct ∧ e.SelectionHit j k ct) :
    ∃ x, Uses e j x ∧ WireHit v.admitted.result.keys.joint x := by
  rcases failure with guard | ⟨k,row,ct,atRow,atCell,other⟩
  · obtain ⟨x, query, hit⟩ := guardian_wire_hit
      (e.opened.members _ (List.mem_of_getElem? (e.column claimed).2.1)) guard
    exact ⟨x, .inl query, hit⟩
  · obtain ⟨c,entry,item,h,slot,_,_,atEntry,atItem,bind,forced⟩ := other
    obtain ⟨x,query,hit⟩ := selection_wire_hit forced
    exact ⟨x, .inr ⟨k,c,entry,item,h,row,ct,slot,atRow,atCell,atEntry,atItem,bind,query⟩, hit⟩

theorem total_or_hit (e : Tally.GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : Tally.BitColumn v.admitted.result.keys.joint d.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    CorrectTotal v.admitted.result.keys.joint reported.1.ballots e.matrix i j n bit ∨
      ∃ x, Uses e j x ∧ WireHit v.admitted.result.keys.joint x := by
  rcases e.reviewed_binary claimed total with good | guard | ⟨k,row,ct,_,atRow,atCell,other⟩
  · exact .inl good
  · exact .inr (wire_of_failure e claimed (.inl guard))
  · exact .inr (wire_of_failure e claimed (.inr ⟨k,row,ct,atRow,atCell,other⟩))

/-- Every reported binary column in a checked packet, including empty
    groups and groups with no distinguished reviewed voter. -/
theorem reported_column {mode pin code} (view : TallyReport.View mode pin code) {ri gi j n out reported}
    (atResult : view.tally.results[ri]? = some out) (atGroup : out.groups[gi]? = some reported)
    (claimed : reported.2[j]? = some n) :
    ∃ e : Tally.GroupEvidence view.tally ri gi out reported,
      let key := view.closed.admitted.result.keys.joint
      let cts := e.matrix.filterMap (·[j]?)
      ((∀ ct ∈ cts, int4096.EncryptsBit key ct) ∧ n = int4096.ones key cts) ∨
        ∃ x, Uses e j x ∧ WireHit key x := by
  obtain ⟨e,_,_,_,_,_,finding⟩ := view.sound_columns atResult atGroup claimed
  exact ⟨e, finding.imp_right (wire_of_failure e claimed)⟩

end Ordinary

namespace Amended
variable {mode : Definition.Mode} {pin code : Digest} {base : AmendedCanvass.Input}
  {v : AmendedCanvass.Checked mode pin code base} {log : TallyLog.Input} {t : AmendedTally.Checked v log}
  {ri gi i j n bit : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}

def Uses (e : AmendedTally.GroupEvidence t ri gi out reported) (j : Nat) (x : Bytes) : Prop :=
  GuardianInput (AmendedTally.parameters v).code (AmendedTally.parameters v).canvassRoot out.contest gi j
    v.audit.timeline.ceremony.keys e.shares (int4096.product (e.matrix.filterMap (·[j]?))) x ∨
  ∃ k row ct, ∃ s : AmendedTally.SignedInput e k row,
    e.matrix[k]? = some row ∧ row[j]? = some ct ∧
    SelectionInput v.audit.timeline.ceremony.keys.joint
      (BallotHeader.binding (ElectionContext.state code
        (DefinitionTimeline.amendmentIds (base.admission.rules.entries.take s.receipt.position)))
          s.receipt.header).digest out.contest s.contribution.part j ct x

private theorem wire_of_failure (e : AmendedTally.GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (failure : SumShares.ForcedFactor (AmendedTally.parameters v).code (AmendedTally.parameters v).canvassRoot
      out.contest gi j v.audit.timeline.ceremony.keys e.shares (int4096.product (e.matrix.filterMap (·[j]?))) ∨
      ∃ k row ct, e.matrix[k]? = some row ∧ row[j]? = some ct ∧ e.SelectionHit j k ct) :
    ∃ x, Uses e j x ∧ WireHit v.audit.timeline.ceremony.keys.joint x := by
  rcases failure with guard | ⟨k,row,ct,_,_,other⟩
  · obtain ⟨x, query, hit⟩ := guardian_wire_hit
      (e.opened.members _ (List.mem_of_getElem? (e.column claimed).2.1)) guard
    exact ⟨x, .inl query, hit⟩
  · obtain ⟨row,s,atRow,atCell,forced⟩ := other
    obtain ⟨x,query,hit⟩ := selection_wire_hit forced
    exact ⟨x, .inr ⟨k,row,ct,s,atRow,atCell,query⟩, hit⟩

theorem total_or_hit (e : AmendedTally.GroupEvidence t ri gi out reported)
    (claimed : reported.2[j]? = some n)
    (total : Tally.BitColumn v.audit.timeline.ceremony.keys.joint
      v.audit.timeline.start.checked.election.authorities.threshold.toNat
      reported.1.ballots e.matrix e.shares i j n bit) :
    CorrectTotal v.audit.timeline.ceremony.keys.joint reported.1.ballots e.matrix i j n bit ∨
      ∃ x, Uses e j x ∧ WireHit v.audit.timeline.ceremony.keys.joint x := by
  rcases e.reviewed_binary claimed total with good | guard | ⟨k,row,ct,_,atRow,atCell,other⟩
  · exact .inl good
  · exact .inr (wire_of_failure e claimed (.inl guard))
  · exact .inr (wire_of_failure e claimed (.inr ⟨k,row,ct,atRow,atCell,other⟩))

/-- Every reported binary column in a checked packet, including empty
    groups and groups with no distinguished reviewed voter. -/
theorem reported_column {mode pin code} (view : AmendedTally.View mode pin code) {ri gi j n out reported}
    (atResult : view.tally.results[ri]? = some out) (atGroup : out.groups[gi]? = some reported)
    (claimed : reported.2[j]? = some n) :
    ∃ e : AmendedTally.GroupEvidence view.tally ri gi out reported,
      let key := view.closed.audit.timeline.ceremony.keys.joint
      let cts := e.matrix.filterMap (·[j]?)
      ((∀ ct ∈ cts, int4096.EncryptsBit key ct) ∧ n = int4096.ones key cts) ∨
        ∃ x, Uses e j x ∧ WireHit key x := by
  obtain ⟨e,_,_,_,_,_,finding⟩ := view.sound_columns atResult atGroup claimed
  exact ⟨e, finding.imp_right (wire_of_failure e claimed)⟩

end Amended

/-- A named surviving option stays attached to the selected receipt and
    the same option ID in the signed group, including on the failure branch. -/
theorem amended_named_total {pin code : Digest} {s : Pending.Saved} {part : Bytes} {j ri : Nat}
    {id : Token} {r : ChoiceWire.Contest} {f : AmendedTally.View .test pin code} {out : Tally.Result}
    (included : f.NamedColumn ri out s part j id (if id ∈ r.selected.val then 1 else 0)) :
    let key := f.closed.audit.timeline.ceremony.keys.joint
    ∃ gi reported, ∃ e : AmendedTally.GroupEvidence f.tally ri gi out reported,
      ∃ k : Nat, ∃ c : SumInput.Contribution, ∃ n : Nat,
        (e.verified.grouped.collected.inputs.filter
          (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
        c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧ c.part = part ∧
        e.verified.grouped.contest.canonical[j]? = some id ∧ reported.2[j]? = some n ∧
        (CorrectTotal key reported.1.ballots e.matrix k j n (if id ∈ r.selected.val then 1 else 0) ∨
          ∃ x, Amended.Uses e j x ∧ WireHit key x) := by
  obtain ⟨gi,reported,e,k,c,n,slot,pos,tracker,partEq,idEq,claimed,total⟩ := included.bit_total
  exact ⟨gi,reported,e,k,c,n,slot,pos,tracker,partEq,idEq,claimed, Amended.total_or_hit e claimed total⟩

/-- Ordinary counted receipts keep their original position, tracker and
    signed part. If two attachments differ under the same digest, retain
    the exact collision witnesses. -/
theorem ordinary_mark_total {pin code : Digest} {s : Pending.Saved} {part : Bytes} {j nonce : Nat}
    {contest id : Token} {r : ChoiceWire.Contest} {f : TallyReport.View .test pin code}
    (included : f.IncludesMark s contest part j nonce (if id ∈ r.selected.val then 1 else 0)) :
    let key := f.closed.admitted.result.keys.joint
    (∃ ri gi out reported, ∃ e : Tally.GroupEvidence f.tally ri gi out reported,
      ∃ k : Nat, ∃ c : SumInput.Contribution, ∃ n : Nat,
        out.contest = contest ∧ (e.verified.grouped.inputs.filter
          (fun a => reported.1.cells.contains a.cell))[k]? = some c ∧
        c.ballot.position = s.position ∧ c.ballot.tracker = s.tracker.val ∧ c.part = part ∧
        reported.2[j]? = some n ∧
        (CorrectTotal key reported.1.ballots e.matrix k j n (if id ∈ r.selected.val then 1 else 0) ∨
          ∃ x, Ordinary.Uses e j x ∧ WireHit key x)) ∨
    ∃ item, f.base.snapshot.ballots[Audit.headerIndex f.base.snapshot.rows s.position]? = some item ∧
      Log.CollideIn (s.ballot.body.header :: s.ballot.body.credential :: s.ballot.body.parts)
        (item.header :: item.credential :: item.parts) := by
  apply included.bit_total.imp_left
  rintro ⟨ri,gi,out,reported,e,k,c,row,n,name,slot,pos,tracker,_,partEq,_,_,claimed,total⟩
  exact ⟨ri,gi,out,reported,e,k,c,n,name,slot,pos,tracker,partEq,claimed,
    Ordinary.total_or_hit e claimed total⟩

/-- The simulator asks only for bytes. The pre-response target is already
    determined by those bytes and the fixed authenticated joint key. -/
noncomputable def wireQueries (key : Nat) (ask : List Bytes → Bytes) (past : List Bytes) : Bytes × Fin q :=
  (ask past, wireTarget key (ask past))

/-- A concrete execution agrees with the sampled table on this exact call.
    The same entry can serve the prover, a verifier and any repeated lookup. -/
def Recorded (key : Nat) (ask : List Bytes → Bytes) (answers : List Bytes) (x : Bytes) : Prop :=
  ((x, wireTarget key x), sha x) ∈ assignments (wireQueries key ask) answers

/-- Evidence for a finite execution: which bytes it uses for its challenge
    and collision checks, and the review property whose failure is counted.
    For a collision, both different inputs must be in the sampled table. -/
def Explained (key : Nat) (correct : Prop) (uses : Bytes → Prop) : Prop :=
  correct ∨ (∃ x, uses x ∧ WireHit key x) ∨ ∃ x y, uses x ∧ uses y ∧ Log.Collide x y

structure Review (key : Nat) where
  correct : Prop
  uses : Bytes → Prop
  explains : Explained key correct uses

/-- Count disagreement for the modeled executions that record every required
    SHA call. The checked verifier hard-codes SHA-256. Agreement on that
    support is explicit and no independence claim is made about SHA-256. -/
theorem review_count_bound (key n : Nat) (ask : List Bytes → Bytes)
    (review : List Bytes → Review key) :
    occurrences (freshTranscripts n) (fun ds => ¬ (review ds).correct ∧
      ∀ x, (review ds).uses x → Recorded key ask ds x) * 2^256 ≤
      (2*n + pairs n) * (freshTranscripts n).length := by
  apply memoized_count_bound n (wireQueries key ask)
  intro ds _ bad
  obtain ⟨x,used,hit⟩ | ⟨x,y,ux,uy,ne,eq⟩ := (review ds).explains.resolve_left bad.1
  · exact .inl ⟨x, wireTarget key x, sha x, bad.2 x used, hit⟩
  · exact .inr ⟨x,y,wireTarget key x,wireTarget key y,sha y,ne,eq ▸ bad.2 x ux,bad.2 y uy⟩

end SafeVote.Format2.ChallengeCount
