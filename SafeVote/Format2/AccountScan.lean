import SafeVote.Format2.AuditReference

/-! # A single indexed admission pass over the pre-close log

A step consumes exactly one decoded row. Only a ballot consumes a header,
only an amendment consumes a signed change, and neither may be skipped.
The account traces are derived in proofs, never produced by replay at runtime.
This stage assumes the supplied roll and changes have been authenticated. -/

namespace SafeVote.Format2.Audit
open Profile

variable {c : LockedLog.Config} {styles : List Definition.Style}

inductive Steps (size : Nat) : Accounts c styles → Nat → List RollPrefix.Row →
    List LockedLog.Earlier → List Roll.Change → Accounts c styles → Prop where
  | done {table i} : Steps size table i [] [] [] table
  | ballot {table i row rows item items changes final entry h}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (u : Updated table h.handle (Ballot work entry item h))
      (tail : Steps size u.table (i + 1) rows items changes final) :
      Steps size table i (row :: rows) (item :: items) changes final
  | amend {table i row rows items change changes final entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (kind : entry.rowType.val = "roll-amend")
      (u : Updated table change.handle (Replacement size i change))
      (tail : Steps size u.table (i + 1) rows items changes final) :
      Steps size table i (row :: rows) items (change :: changes) final
  | skip {table i row rows items changes final entry}
      (decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw = .ok entry)
      (other : entry.rowType.val ≠ "ballot-header")
      (unrelated : entry.rowType.val ≠ "roll-amend")
      (tail : Steps size table (i + 1) rows items changes final) :
      Steps size table i (row :: rows) items changes final

/-- Carry an erased proof continuation so all three recursive calls are tail calls. -/
private def walk (size : Nat) (goal : Accounts c styles → Prop) (code : Digest)
    (pin : code = c.history.code) (table : Accounts c styles) (i : Nat)
    (rows : List RollPrefix.Row) (items : List LockedLog.Earlier) (changes : List Roll.Change)
    (extend : ∀ final, Steps size table i rows items changes final → goal final) :
    Check { final // goal final } :=
  match rows with
  | [] => match items, changes with
    | [], [] => .ok ⟨table, extend _ .done⟩
    | _ :: _, _ => .error "encoding.shape"
    | [], _ :: _ => .error "amend.credential"
  | row :: rest =>
    match decoded : LogEntry.decode ⟨16, Log.maxEntryBytes⟩ row.raw with
    | .error e => .error e
    | .ok entry =>
      if kind : entry.rowType.val = "ballot-header" then
        match items with
        | [] => .error "row.missing"
        | item :: later =>
          match bound : BallotHeader.bind c.version code entry item.header with
          | .error e => .error e
          | .ok h =>
            match ballot table work entry item h (pin ▸ bound) with
            | .error e => .error e
            | .ok u => walk size goal code pin u.table (i+1) rest later changes
                fun final t => extend final (.ballot decoded u t)
      else if amend : entry.rowType.val = "roll-amend" then
        match changes with
        | [] => .error "amend.credential"
        | change :: later =>
          match replace table size i change with
          | .error e => .error e
          | .ok u => walk size goal code pin u.table (i+1) rest items later
              fun final t => extend final (.amend decoded amend u t)
      else walk size goal code pin table (i+1) rest items changes
          fun final t => extend final (.skip decoded kind amend t)

variable {size i : Nat} {table final : Accounts c styles} {rows : List RollPrefix.Row}
  {items : List LockedLog.Earlier} {changes : List Roll.Change}

/-- All amendment positions and all ballot digests match the two ordered
    projections of the raw log, irrespective of who owns each row. -/
theorem Steps.consumed (t : Steps size table i rows items changes final) :
    changes.map (fun ch => ch.position.toNat) = RollPrefix.amendmentPositions (rows.map RollPrefix.Row.raw) i ∧
    items.map (fun b => sha b.header) =
      (LockedLog.publicHeaders (rows.map RollPrefix.Row.raw)).map (fun e => e.bodyDigest.val) := by
  induction t with
  | done => exact ⟨rfl, rfl⟩
  | ballot decoded u _ ih =>
    have ok := BallotHeader.bind_ok u.checked.1
    simp [ih.1, ih.2, RollPrefix.amendmentPositions, LockedLog.publicHeaders, decoded, ok.2.1,
      ok.2.2.2.2.2.1]
  | amend decoded kind u _ ih =>
    simp [ih.1, ih.2, RollPrefix.amendmentPositions, LockedLog.publicHeaders, decoded, kind, u.checked.1]
  | skip decoded other unrelated _ ih =>
    simp [ih.1, ih.2, RollPrefix.amendmentPositions, LockedLog.publicHeaders, decoded, other, unrelated]

theorem Steps.registration_eq (t : Steps size table i rows items changes final) (tag : Bytes) :
    (final[tag]?).map Account.registration = (table[tag]?).map Account.registration := by
  induction t with
  | done => rfl
  | ballot _ u _ ih | amend _ _ u _ ih => exact ih.trans (u.registration_eq tag)
  | skip _ _ _ _ ih => exact ih


private theorem subject_eq {entry : LogEntry} {item : LockedLog.Earlier} {h : BallotHeader}
    (bound : BallotHeader.bind c.version c.history.code entry item.header = .ok h) :
    subject entry = h.handle.val := by
  simp [subject, (BallotHeader.bind_ok bound).2.2.2.2.2.2.2, BallotHeader.publicFields]

/-- Ownership is tested against the original roll, even after a reissue. -/
theorem Steps.owned (t : Steps size table i rows items changes final) :
    (LockedLog.publicHeaders (rows.map RollPrefix.Row.raw)).all
      (fun e => table[subject e]?.isSome) = true ∧
    changes.all (fun ch => table[ch.handle.val]?.isSome) = true := by
  induction t with
  | done => exact ⟨rfl, rfl⟩
  | ballot decoded u _ ih =>
    have known := fun tag => congrArg Option.isSome (u.registration_eq tag)
    simp only [Option.isSome_map] at known
    simp [known, LockedLog.publicHeaders, decoded, (BallotHeader.bind_ok u.checked.1).2.1,
      subject_eq (c := c) u.checked.1, Std.TreeMap.mem_iff_isSome_getElem?.mpr (by rw [u.found]; rfl)] at ih ⊢
    exact ih
  | amend decoded kind u _ ih =>
    have known := fun tag => congrArg Option.isSome (u.registration_eq tag)
    simp only [Option.isSome_map] at known
    simp [known, LockedLog.publicHeaders, decoded, kind, Std.TreeMap.mem_iff_isSome_getElem?.mpr (by rw [u.found]; rfl)] at ih ⊢
    exact ih
  | skip decoded other _ _ ih =>
    simpa [LockedLog.publicHeaders, decoded, other] using ih

private theorem advance {r : Registration c styles} {s : Roll.Current} {a : Admission.State}
    {step : Account c styles → Account c styles → Prop} {handle : Digest}
    (u : Updated table handle step) (mine : handle = r.leaf.handle)
    (found : table[r.leaf.handle.val]? = some ⟨r,s,a⟩) :
    step ⟨r,s,a⟩ ⟨r,u.next.current,u.next.admission⟩ ∧
      u.table[r.leaf.handle.val]? = some ⟨r,u.next.current,u.next.admission⟩ := by
  rw [← mine, u.found] at found
  have old := Option.some.inj found
  have same : u.next = ⟨r,u.next.current,u.next.admission⟩ := by
    conv => lhs; change Account.mk u.next.registration u.next.current u.next.admission
    rw [u.immutable, old]
  exact ⟨by simpa only [← same, ← old] using u.checked, by rw [← mine, u.changed, ← same]⟩

private def forOwner (rows : List RollPrefix.Row) (items : List LockedLog.Earlier)
    (handle : Digest) :=
  (LockedLog.publicHeaders (rows.map RollPrefix.Row.raw)).zipWith (fun e b =>
    if subject e == handle.val then b else {header := b.header}) items

private theorem singleton {ctx : Roll.Context} {handle : Digest} {s last : Roll.Current}
    {ch : Roll.Change} (one : Roll.Chain ctx handle s [ch] last) :
    Roll.ValidChange ctx handle s ch ∧ last = s.advance ch := by
  cases one with
  | step valid rest => cases rest; exact ⟨valid,rfl⟩

/-- Projection commutes with the single pass, including foreign headers,
    credential changes, revision state and the exact resulting lookup. -/
theorem Steps.account (t : Steps size table i rows items changes final)
    (r : Registration c styles) {s : Roll.Current} {a : Admission.State}
    (found : table[r.leaf.handle.val]? = some ⟨r,s,a⟩) :
    ∃ last state es,
      final[r.leaf.handle.val]? = some ⟨r,last,state⟩ ∧
      Roll.Chain (r.start.config.context size 1) r.leaf.handle s (selected changes r.leaf) last ∧
      LockedLog.Trace r.start.config r.leaf work i s.id rows (forOwner rows items r.leaf.handle)
        (selected changes r.leaf) es ∧
      Admission.run c.replacement a es = .ok state := by
  induction t generalizing s a with
  | done => exact ⟨s,a,[],found,.done _,.nil,rfl⟩
  | @skip table i row rows items changes final entry decoded other unrelated tail ih =>
    obtain ⟨last,state,es,lookup,chain,trace,run⟩ := ih found
    refine ⟨last,state,es,lookup,chain,?_,run⟩
    simpa [forOwner, LockedLog.publicHeaders, decoded, other] using
      LockedLog.Trace.skip decoded other trace
  | @amend table i row rows items change changes final entry decoded kind u tail ih =>
    have other : entry.rowType.val ≠ "ballot-header" := by simp [kind]
    by_cases mine : change.handle = r.leaf.handle
    · obtain ⟨⟨position,proof,admitted⟩,next⟩ := advance u mine found
      obtain ⟨last,state,es,lookup,chain,trace,run⟩ := ih next
      refine ⟨last,state,.replace change.effect :: es,lookup,?_,?_,by rw [Admission.run,admitted]; exact run⟩
      · simp only [selected, List.filter_cons, mine, beq_self_eq_true, ↓reduceIte]
        rw [(singleton proof).2] at chain
        exact .step (singleton proof).1 chain
      · have eq : u.next.current.id = change.newId := congrArg Roll.Current.id (singleton proof).2
        rw [eq] at trace
        simpa [selected, List.filter_cons, mine, forOwner, LockedLog.publicHeaders, decoded, kind] using
          LockedLog.Trace.replace (current := s.id) decoded kind position trace
    · have diff : r.leaf.handle.val ≠ change.handle.val := fun h => mine (Subtype.ext h.symm)
      obtain ⟨last,state,es,lookup,chain,trace,run⟩ := ih ((u.unchanged _ diff).trans found)
      refine ⟨last,state,es,lookup,by simpa [selected,List.filter_cons,Ne.symm diff] using chain,?_,run⟩
      simpa [selected, List.filter_cons, Ne.symm diff, forOwner, LockedLog.publicHeaders, decoded, kind] using
        LockedLog.Trace.skip decoded other trace
  | @ballot table i row rows item items changes final entry h decoded u tail ih =>
    have kind := (BallotHeader.bind_ok u.checked.1).2.1
    have tag := subject_eq (c := c) (item := item) u.checked.1
    by_cases mine : h.handle = r.leaf.handle
    · obtain ⟨⟨bound,same,zero,⟨checked⟩,admitted⟩,next⟩ := advance u mine found
      change u.next.current = s at same
      rw [same] at next
      obtain ⟨last,state,es,lookup,chain,trace,run⟩ := ih next
      refine ⟨last,state,.ballot h.revision :: es,lookup,chain,?_,by rw [Admission.run,admitted]; exact run⟩
      simpa [forOwner, LockedLog.publicHeaders, decoded, kind, tag, mine] using
        LockedLog.Trace.ballot (c := r.start.config) (item := item) decoded bound zero mine checked trace
    · have diff : r.leaf.handle.val ≠ h.handle.val := fun e => mine (Subtype.ext e.symm)
      obtain ⟨last,state,es,lookup,chain,trace,run⟩ := ih ((u.unchanged _ diff).trans found)
      refine ⟨last,state,es,lookup,chain,?_,run⟩
      simpa [forOwner, LockedLog.publicHeaders, decoded, kind, tag, Ne.symm diff] using
        LockedLog.Trace.foreign (c := r.start.config) (item := {header := item.header}) decoded u.checked.1
          u.checked.2.2.1 mine ⟨rfl,rfl⟩ trace


variable {x : Input}

/-- The original audit contract follows from one scan. There is no extra
    per-leaf pass in the executable: the reconstruction lives in Prop. -/
theorem Steps.complete (idx : AccountIndex c styles x.roll)
    (t : Steps x.rows.length idx.table 0 x.rows x.ballots changes final) :
    Complete c styles x changes := by
  refine ⟨?_, ?_, ?_, ?_⟩
  · have length := congrArg List.length t.consumed.2
    simpa only [Input.headers, List.length_map] using length.symm
  · simpa only [Input.headers, idx.knows_eq] using t.owned.1
  · simpa only [idx.knows_eq] using t.owned.2
  · intro pair mem
    rw [← idx.ordered] at mem
    obtain ⟨r, member, rfl⟩ := List.mem_map.mp mem
    have initial := (idx.lookup r.leaf.handle.val r.start).mpr ⟨r,member,rfl,rfl⟩
    obtain ⟨last,state,es,_,chain,trace,run⟩ := t.account r
      (s := Roll.initial r.leaf) (a := Admission.initial) initial
    exact ⟨⟨r.leaf,r.read,r.key,r.initial,r.style,r.listed,r.styled,r.assigned,
      last,chain,es,trace,state,run⟩⟩

structure Scanned (c : LockedLog.Config) (styles : List Definition.Style) (x : Input)
    (changes : List Roll.Change) where
  initialIndex : AccountIndex c styles x.roll
  final : Accounts c styles
  steps : Steps x.rows.length initialIndex.table 0 x.rows x.ballots changes final

theorem Scanned.complete (s : Scanned c styles x changes) : Complete c styles x changes :=
  s.steps.complete s.initialIndex

/-- Admission only. The caller supplies changes authenticated against all
    rows in this order, and registrations from the audited roll. Test-only
    projections can exercise this layer without new checkpoint signatures. -/
def scanAccounts (c : LockedLog.Config) (styles : List Definition.Style)
    (x : Input) (changes : List Roll.Change) (workload : Workload := .preview) :
    Check (Scanned c styles x changes) := do
  require (fits x 0 workload && (changes.take 257).length ≤ 256) "limits.exceeded"
  let idx ← match workload with
    | .preview => AccountIndex.build c styles x.roll
    | .county => AccountIndex.buildCounty c styles x.roll
  let result ← walk x.rows.length (Steps x.rows.length idx.table 0 x.rows x.ballots changes)
    c.history.code rfl idx.table 0 x.rows x.ballots changes fun _ t => t
  return ⟨idx,result.val,result.property⟩

end SafeVote.Format2.Audit
