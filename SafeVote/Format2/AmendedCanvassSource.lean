import SafeVote.Format2.Contribution
import SafeVote.Format2.AmendedCanvass
import SafeVote.Format2.AmendedSource
import SafeVote.Format2.AdmittedPart

/-! # Sources of selected ballots in a changing election

The registered handle fixes credential succession across all definition
epochs. A selected ballot contributes only references retained from its
own signed header, at their original positions in the encrypted evidence. -/

namespace SafeVote.Format2
open Profile Cbor

namespace AmendedScan
variable {mode : Definition.Mode} {c : LockedLog.Config} {styles : List Definition.Style}
  {r : DefinitionTimeline.Result mode} {table final : Audit.Accounts c styles}
  {pos : Nat} {ids : List Digest} {rows : List Bytes} {items : List LockedLog.Earlier}
  {changes : List Roll.Change} {receipts : List Receipt}

private theorem advanced {ctx : Roll.Context} {handle : Digest} {s t : Roll.Current}
    {change : Roll.Change} (chain : Roll.Chain ctx handle s [change] t) :
    t = s.advance change := by
  cases chain with
  | step _ tail => cases tail; rfl

/-- A later keep-earlier or a new replacement policy never clears an
    earlier void. The bound is on log position, independent of revision. -/
theorem Trace.cutoff (t : Trace r table pos ids rows items changes final receipts)
    {tag : Bytes} {a : Audit.Account c styles} (found : table[tag]? = some a)
    (prior : ∀ n ∈ a.current.voidBefore, n.toNat < pos) (p : Nat) :
    ∃ last, final[tag]? = some last ∧
      ((∀ i ∈ last.current.voidBefore, i.toNat ≤ p) ↔
        (∀ i ∈ a.current.voidBefore, i.toNat ≤ p) ∧
        ∀ ch ∈ changes, ch.handle.val = tag → ch.effect = .voidEarlier → ch.position.toNat ≤ p) := by
  induction t generalizing a with
  | done => exact ⟨a, found, by simp⟩
  | amend _ _ _ ih | skip _ _ _ _ _ ih =>
    exact ih found fun i h => Nat.lt_succ_of_lt (prior i h)
  | @ballot _ _ _ _ _ _ _ _ _ _ _ h _ _ _ _ u _ _ ih =>
    by_cases same : tag = h.handle.val
    · subst tag
      rw [u.found] at found
      cases found
      have eq := u.checked.2.2.1
      have next := ih u.changed (by rw [eq]; exact fun i h => Nat.lt_succ_of_lt (prior i h))
      rwa [eq] at next
    · exact ih ((u.unchanged _ same).trans found) fun i h => Nat.lt_succ_of_lt (prior i h)
  | @replace _ n _ _ _ _ change _ _ _ _ _ _ _ _ u _ ih =>
    by_cases same : tag = change.handle.val
    · subst tag
      rw [u.found] at found
      cases found
      have eq := advanced u.checked.2.1
      have here := u.checked.1
      have next : ∀ i ∈ u.next.current.voidBefore, i.toNat < n + 1 := by
        rw [eq]
        cases effect : change.effect with
        | keepEarlier =>
          simp only [Roll.Current.advance, effect]
          exact fun i h => Nat.lt_succ_of_lt (prior i h)
        | voidEarlier => simp [Roll.Current.advance, effect, here]
      obtain ⟨last, lookup, iff⟩ := ih u.changed next
      refine ⟨last, lookup, ?_⟩
      rw [iff, eq]
      cases effect : change.effect with
      | keepEarlier => simp [Roll.Current.advance, effect]
      | voidEarlier =>
        simp only [Roll.Current.advance, effect, Option.mem_def, Option.some.injEq,
          List.forall_mem_cons, forall_eq', true_implies]
        exact ⟨fun h => ⟨fun i hi => by have lt := prior i hi; omega, h⟩, And.right⟩
    · obtain ⟨last, lookup, iff⟩ := ih ((u.unchanged _ same).trans found)
        (fun i h => Nat.lt_succ_of_lt (prior i h))
      exact ⟨last, lookup, by simpa [Ne.symm same] using iff⟩

end AmendedScan

namespace AmendedAccount

/-- Locate a signed reference in its original contest order. The list of
    retained references can be shorter, and its indices are never used here. -/
theorem Verified.slot {c : LockedLog.Config} {styles : List Definition.Style}
    {current : Definition.Election} {ids : List Digest} {entry : LogEntry}
    {item : LockedLog.Earlier} {h : BallotHeader} {old : Audit.Account c styles}
    (v : Verified current ids entry item h old) {id : Token} {digest : Digest}
    (member : (id, digest) ∈ h.parts.val) :
    ∃ (j : Nat) (shape : ContestShape) (part : Bytes),
      v.style.ballot.contests[j]? = some shape ∧ shape.id = id ∧
      item.parts[j]? = some part ∧ h.parts.val[j]? = some (id, digest) ∧
      (∀ (k : Nat) (d : Digest), h.parts.val[k]? = some (id, d) → k = j) ∧
      sha part = digest.val ∧ ContestProof.verify shape Audit.work
        (BallotHeader.binding (ElectionContext.state c.history.code ids) h).digest
        c.history.keys.joint digest part = .ok () := by
  have ok := v.checked.verified
  rw [v.same] at ok
  unfold DraftBallot.checkParts at ok
  iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨u, style, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, length, _⟩ := Profile.Checked.bind_ok.mp ok
  have size : item.parts.length = v.style.ballot.contests.length := eq_of_beq (Profile.Checked.require_ok.mp length)
  obtain ⟨_, idsEq, unique⟩ := BallotPart.checkStyle_ok style
  obtain ⟨j, atRef⟩ := List.mem_iff_getElem?.mp member
  have key : (h.parts.val.map Prod.fst)[j]? = some id := by rw [List.getElem?_map, atRef]; rfl
  have atShape := key
  rw [idsEq, List.getElem?_map] at atShape
  obtain ⟨shape, found, named⟩ := Option.map_eq_some_iff.mp atShape
  have bound : j < item.parts.length := by
    rw [size]
    exact (List.getElem?_eq_some_iff.mp found).choose
  have atPart := List.getElem?_eq_getElem bound
  obtain ⟨d, ref, hash, verified⟩ := v.part found atPart
  rw [named, atRef] at ref
  cases ref
  refine ⟨j, shape, _, found, named, atPart, atRef, ?_, hash, verified⟩
  intro k d atK
  apply Eq.symm
  apply (List.Nodup.getElem?_inj (List.getElem?_eq_some_iff.mp key).choose unique).mp
  rw [key, List.getElem?_map, atK]
  rfl

end AmendedAccount

namespace AmendedCanvass
open AmendedScan DefinitionTimeline
variable {mode : Definition.Mode} {pin code : Digest} {x : Input} {b : AmendedScan.Receipt}

theorem Checked.survives (v : Checked mode pin code x) (selected : b ∈ v.selected) :
    b.position < v.schedule.voting.position ∧
    ∀ ch ∈ v.audit.changes, ch.handle = b.header.handle → ch.effect = .voidEarlier →
      ch.position.toNat ≤ b.position := by
  have chosen := List.mem_map_of_mem (f := asBallot) selected
  rw [v.exactOrder] at chosen
  obtain ⟨scheduled, eligibleForCount⟩ := Canvass.counted_selected chosen
  refine ⟨(Lifecycle.schedule_ordered v.scheduled).2 _ scheduled, ?_⟩
  obtain ⟨reg, member, same⟩ := List.mem_map.mp (Canvass.counted_iff_last.mp chosen).1
  have found := (v.audit.index.lookup _ _).mpr ⟨reg, member, same, rfl⟩
  obtain ⟨last, lookup, cutoff⟩ := v.audit.trace.cutoff found
    (by simp [Audit.Registration.start, Roll.initial]) b.position
  simp only [eligible, Canvass.eligible, Bool.and_eq_true] at eligibleForCount
  have survives := eligibleForCount.1.1
  rw [lookup, Option.bind_some] at survives
  have prior := (cutoff.mp (fun i h => of_decide_eq_true
    ((Option.all_eq_true _ _).mp survives i h))).2
  exact fun ch mem handle => prior ch mem (congrArg Subtype.val handle)

theorem Checked.receipt_index (v : Checked mode pin code x) (selected : b ∈ v.selected) :
    ∃ i : Nat, v.audit.receipts[i]? = some b ∧
      ∀ (j : Nat) (other : AmendedScan.Receipt), v.audit.receipts[j]? = some other → other.position = b.position → j = i := by
  obtain ⟨i, hit⟩ := List.mem_iff_getElem?.mp (v.original _ selected)
  refine ⟨i, hit, ?_⟩
  intro j other found same
  obtain ⟨_, _, _, _, left, _⟩ := v.audit.trace.source found
  obtain ⟨_, _, _, _, right, _⟩ := v.audit.trace.source hit
  rw [same] at left
  exact left.symm.trans right

/-- The position is sufficient to identify a selected receipt among all
    authenticated receipts, including its header and surviving parts. -/
theorem Checked.receipt_eq_of_position (v : Checked mode pin code x) {r : AmendedScan.Receipt}
    (selected : r ∈ v.selected) (member : b ∈ v.audit.receipts) (pos : b.position = r.position) :
    b = r := by
  obtain ⟨_, located, unique⟩ := v.receipt_index selected
  obtain ⟨j, other⟩ := List.mem_iff_getElem?.mp member
  rw [unique j b other pos] at other
  exact Option.some.inj (other.symm.trans located)

/-- A ballot's eligibility uses the final policy, rulings and credential
    cutoff. Its position is compared with all authenticated receipts for the
    handle, including those whose contests were later voided. -/
structure Checked.LatestEligible (v : Checked mode pin code x) (b : AmendedScan.Receipt) : Prop where
  registered : b.header.handle.val ∈ handles (x := x) v.audit
  admitted : b ∈ v.audit.receipts
  eligible : AmendedCanvass.eligible (x := x) v.audit v.schedule (asBallot b)
  beforeClose : b.position < v.certified.voting.body.size.toNat
  greatest : ∀ c ∈ v.audit.receipts, AmendedCanvass.eligible (x := x) v.audit v.schedule
    (asBallot c) → c.header.handle = b.header.handle → c = b ∨ c.position < b.position

/-- The equivalence holds for the full receipt (including its retained
    parts). A log position identifies its unique authenticated receipt. -/
theorem Checked.selected_iff_latest (v : Checked mode pin code x) (b : AmendedScan.Receipt) :
    b ∈ v.selected ↔ v.LatestEligible b := by
  have ordered := (Lifecycle.schedule_ordered v.scheduled).1
  constructor
  · intro sel
    have chosen := List.mem_map_of_mem (f := asBallot) sel
    rw [v.exactOrder] at chosen
    obtain ⟨registered, _, allowed, _⟩ := (Canvass.select_iff_greatest ordered _).mp chosen
    have signedSize := v.certified.voting.position
    obtain ⟨ends, length, _⟩ := v.certified.positioned
    simp only [Lifecycle.Boundary.prior, List.length_map, List.length_take] at signedSize
    have before := (v.survives sel).1
    refine ⟨registered, v.original _ sel, allowed, by omega, ?_⟩
    intro c mem ok same
    have inSchedule : asBallot c ∈ v.schedule.ballots := v.aligned ▸ List.mem_map_of_mem mem
    rcases Canvass.select_latest ordered chosen inSchedule ok (congrArg Subtype.val same) with
      eq | earlier
    · exact .inl (v.receipt_eq_of_position sel mem (congrArg Canvass.Ballot.position eq))
    · exact .inr earlier
  · intro latest
    have member : asBallot b ∈ v.schedule.ballots := v.aligned ▸ List.mem_map_of_mem latest.admitted
    have selected : asBallot b ∈ v.selected.map asBallot := by
      rw [v.exactOrder]
      apply (Canvass.select_iff_greatest ordered _).mpr
      refine ⟨latest.registered, member, latest.eligible, ?_⟩
      intro c mem ok same
      rw [← v.aligned] at mem
      obtain ⟨r, inside, rfl⟩ := List.mem_map.mp mem
      rcases latest.greatest r inside ok (Subtype.ext same) with rfl | earlier
      · exact Nat.le_refl _
      · exact Nat.le_of_lt earlier
    obtain ⟨r, sel, eq⟩ := List.mem_map.mp selected
    exact (v.receipt_eq_of_position sel latest.admitted (congrArg Canvass.Ballot.position eq.symm)) ▸ sel

/-- Recompute the cryptographic context from the authenticated definition,
    frozen roll and ceremony. Amendments change only the state below it. -/
def Checked.ballotCode (v : Checked mode pin code x) : Digest :=
  ElectionContext.election v.audit.timeline.start.pin (ContestProof.digest x.admission.rules.head)
    v.audit.timeline.ceremony.digest v.audit.timeline.ceremony.keys

/-- The original encrypted bytes for a retained contest. The evidence
    index counts headers. The slot counts contests in the ballot's own
    style, independently of the final display order and any other voids. -/
structure SignedPart (v : Checked mode pin code x) (b : AmendedScan.Receipt)
    (id : Token) (digest : Digest) where
  index : Nat
  entry : LogEntry
  item : LockedLog.Earlier
  receipt : v.audit.receipts[index]? = some b
  indexed : (LockedLog.publicHeaders (x.admission.rules.entries.take b.position)).length = index
  row : x.admission.rules.entries[b.position]? = some (LogEntry.codec.encode entry)
  attached : x.admission.ballots[index]? = some item
  bound : BallotHeader.bind 1 v.ballotCode entry item.header = .ok b.header
  tracker : b.tracker = entry.id
  epoch : Epoch mode
  active : v.audit.timeline.epochAt? b.header.state.toNat = some epoch
  leaf : Roll.Leaf
  registered : ∃ reg ∈ v.audit.index.roster, reg.leaf = leaf
  handle : leaf.handle = b.header.handle
  credential : Credential
  allowed : Credential.read epoch.checked.election.policy.allowed
    epoch.checked.election.authorities.authorities b.header.credentialId item.credential =
      .ok credential
  signed : Sig.verify (.composite SignedBallot.algorithm) credential.pub.val
    (BallotHeader.signingInput 1 v.ballotCode b.header) b.header.signature.val
    SignedBallot.context = true
  style : Definition.Style
  listed : style ∈ epoch.checked.election.styles
  styled : style.ballot.id = b.header.styleId
  assigned : style.units.contains leaf.unitId.val = true
  slot : Nat
  shape : ContestShape
  raw : Bytes
  contest : style.ballot.contests[slot]? = some shape
  named : shape.id = id
  part : item.parts[slot]? = some raw
  reference : b.header.parts.val[slot]? = some (id, digest)
  unique : ∀ (k : Nat) (d : Digest), b.header.parts.val[k]? = some (id, d) → k = slot
  hash : sha raw = digest.val
  verified : ContestProof.verify shape Audit.work
    (BallotHeader.binding (ElectionContext.state v.ballotCode
      (amendmentIds (x.admission.rules.entries.take b.position))) b.header).digest
    v.audit.timeline.ceremony.keys.joint digest raw = .ok ()

variable {id : Token} {digest : Digest}

theorem Checked.retained_source (v : Checked mode pin code x) (selected : b ∈ v.selected)
    (retained : (id, digest) ∈ b.retained) : Nonempty (SignedPart v b id digest) := by
  obtain ⟨i, hit, _⟩ := v.receipt_index selected
  obtain ⟨entry, item, row, attached, indexed, ⟨source⟩⟩ := v.audit.trace.source hit
  obtain ⟨verified⟩ := source.update.checked.2.2.2.1
  obtain ⟨slot, shape, raw, contest, named, part, ref, unique, hash, ok⟩ :=
    verified.slot (source.retained.1.subset retained)
  refine ⟨⟨i, entry, item, hit, indexed, row, attached, source.update.checked.1,
    source.tracker, source.epoch, ?_, source.update.old.registration.leaf, ?_,
    source.update.named, verified.checked.credential, ?_, ?_, verified.style,
    verified.listed, ?_, verified.assigned, slot, shape,
    raw, contest, named, part, ref, unique, hash, ok⟩⟩
  · rw [verified.state]
    exact source.active
  · have registered := source.registration
    rw [v.audit.trace.registration_eq] at registered
    obtain ⟨a, found, old⟩ := Option.map_eq_some_iff.mp registered
    obtain ⟨reg, mem, _, start⟩ := (v.audit.index.lookup _ _).mp found
    exact ⟨reg, mem, congrArg Audit.Registration.leaf
      ((congrArg Audit.Account.registration start).trans old)⟩
  · rw [source.update.checked.credential]
    exact verified.checked.eligibleKey
  · have signed := verified.checked.signed
    rw [verified.same] at signed
    exact signed
  · exact verified.styled.trans source.update.checked.styled.symm

/-- An erased admission witness for the aggregate reader. -/
theorem SignedPart.admitted {v : Checked mode pin code x} (s : SignedPart v b id digest) :
    SumAggregate.Admitted s.raw :=
  ⟨s.shape, _, _, _, digest, s.verified⟩

private theorem find_unique {α : Type} {xs : List α} {i : Nat} {a : α}
    (p : α → Bool) (atIndex : xs[i]? = some a) (hit : p a = true)
    (unique : ∀ (j : Nat) (x : α), xs[j]? = some x → p x = true → j = i) :
    xs.findIdx p = i := by
  have lt := List.findIdx_lt_length_of_exists (xs := xs) (p := p)
    ⟨a, List.mem_iff_getElem?.mpr ⟨i, atIndex⟩, hit⟩
  exact unique _ _ (List.getElem?_eq_getElem lt) List.findIdx_getElem

/-- Resolve the public position and contest id in the original lists. Neither
    the filtered part index nor the selected ballot index is a source index. -/
def contribution (v : Checked mode pin code x) (b : AmendedScan.Receipt)
    (member : b ∈ v.selected) (p : Token × Digest) (ret : p ∈ b.retained) :
    Check { c : SumInput.Contribution // c.ballot = asBallot b ∧ SumAggregate.Admitted c.part ∧
      ∃ s : SignedPart v b p.1 p.2, c.part = s.raw ∧ c.cell = ⟨s.leaf.unitId, s.leaf.category⟩ } := do
  let index := v.audit.receipts.findIdx fun q => q.position == b.position
  let slot := b.header.parts.val.findIdx fun ref => ref.1 == p.1
  match lookup : v.audit.index.table[b.header.handle.val]? with
  | none => throw "ballot.handle"
  | some a =>
    match found : x.admission.ballots[index]? with
    | none => throw "row.missing"
    | some item =>
      match bytes : item.parts[slot]? with
      | none => throw "ballot.part"
      | some raw =>
        let leaf := a.registration.leaf
        return ⟨⟨asBallot b, ⟨leaf.unitId, leaf.category⟩, raw⟩, by
          obtain ⟨s⟩ := v.retained_source member ret
          have atIndex : index = s.index := by
            apply find_unique (fun q => q.position == b.position) s.receipt (by simp)
            intro j other hit eq
            obtain ⟨_, _, _, _, count, _⟩ := v.audit.trace.source hit
            rw [eq_of_beq eq] at count
            exact count.symm.trans s.indexed
          have atSlot : slot = s.slot := by
            apply find_unique (fun ref => ref.1 == p.1) s.reference (by simp)
            rintro k ⟨id, d⟩ hit same
            have eq : id = p.1 := eq_of_beq same
            exact s.unique k d (by rw [← eq]; exact hit)
          have exactBytes : raw = s.raw := by
            have itemEq : item = s.item := Option.some.inj (found.symm.trans (atIndex ▸ s.attached))
            rw [itemEq, atSlot, s.part] at bytes
            exact (Option.some.inj bytes).symm
          have exactLeaf : leaf = s.leaf := by
            obtain ⟨reg, listed, named⟩ := s.registered
            have actual := (v.audit.index.lookup _ _).mpr
              ⟨reg, listed, congrArg Subtype.val (named ▸ s.handle : reg.leaf.handle = b.header.handle), rfl⟩
            have aEq := Option.some.inj (lookup.symm.trans actual)
            exact (congrArg (fun acct => acct.registration.leaf) aEq).trans named
          exact ⟨rfl, exactBytes.symm ▸ s.admitted, s, exactBytes, by dsimp; rw [exactLeaf]⟩⟩

theorem Checked.ballotCode_eq (v : Checked mode pin code x) : v.ballotCode = code :=
  (DefinitionTimeline.verifyRows_pins v.audit.replayed).code

end AmendedCanvass
end SafeVote.Format2
