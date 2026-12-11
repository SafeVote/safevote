import SafeVote.Format2.AmendedReviewedTotal

/-! # The option ID at a retained ciphertext column -/
namespace SafeVote.Format2
open Profile Cbor DefinitionTimeline

namespace DefinitionEffects

private noncomputable def firstField : Value → Option Value
  | .array (x :: _) => some x
  | _ => none

private theorem columns {xs : List Value} {labels : List Definition.OptionLabel}
    {identities : List Value} {f : Value → Check Definition.OptionLabel} {g : Value → Check Value}
    (l : xs.mapM f = .ok labels) (r : xs.mapM g = .ok identities)
    (step : ∀ x a b, f x = .ok a → g x = .ok b →
      (encode b).size ≤ (encode x).size ∧ firstField b = some (.text a.id.val)) :
    (encodeAll identities).size ≤ (encodeAll xs).size ∧ identities.length = xs.length ∧
    identities.map firstField = labels.map (fun a => some (.text a.id.val : Value)) := by
  induction xs generalizing labels identities with
  | nil => cases l; cases r; simp
  | cons x xs ih =>
    rw [List.mapM_cons] at l r
    obtain ⟨a, left, l⟩ := Profile.Checked.bind_ok.mp l
    obtain ⟨as, ls, last⟩ := Profile.Checked.bind_ok.mp l
    obtain ⟨b, right, r⟩ := Profile.Checked.bind_ok.mp r
    obtain ⟨bs, rs, done⟩ := Profile.Checked.bind_ok.mp r
    cases last
    cases done
    obtain ⟨size, eq⟩ := step x a b left right
    obtain ⟨le, len, tail⟩ := ih ls rs
    simp only [encodeAll_cons, ByteArray.size_append, List.length_cons, List.map_cons,
      eq, len, tail, and_true]
    exact Nat.add_le_add size le

private theorem token_value {v : Value} {t : Token} (ok : Definition.token v = .ok t) :
    v = .text t.val := by
  unfold Definition.token at ok
  cases dec : Codec.token.dec v with
  | error => rw [dec] at ok; cases ok
  | ok t' =>
    rw [dec] at ok
    cases ok
    exact (Codec.token.enc_dec _ _ dec).symm

private theorem projected {caps units candidates} {raw : Value}
    {c : Definition.Contest} {a : Contest}
    (parsed : Definition.contest caps units candidates raw = .ok c)
    (checked : contest raw = .ok a) :
    a.body = encode raw ∧ a.id = c.shape.id ∧ a.layout.size ≤ a.body.size ∧
    ∃ ids rest, a.layout = encode (.array (.array ids :: rest)) ∧
      ids.map firstField = c.canonical.map (fun id => some (.text id.val : Value)) := by
  unfold Definition.contest at parsed
  split at parsed
  · obtain ⟨key, name, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    iterate 8 obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨labels, decoded, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    cases Profile.Checked.pure_ok.mp parsed
    unfold contest at checked
    dsimp only at checked
    obtain ⟨ids, interpreted, checked⟩ := Profile.Checked.bind_ok.mp checked
    obtain ⟨_, same, done⟩ := Profile.Checked.bind_ok.mp checked
    cases Except.ok.inj (same.symm.trans name)
    cases Profile.Checked.pure_ok.mp done
    have cols := columns decoded interpreted
    have agree := cols (by
      intro x a b l r
      conv at l => lhs; whnf
      split at l
      · obtain ⟨_, _, l⟩ := Profile.Checked.bind_ok.mp l
        obtain ⟨_, _, l⟩ := Profile.Checked.bind_ok.mp l
        conv at r => lhs; whnf
        obtain ⟨id, ident, r⟩ := Profile.Checked.bind_ok.mp r
        cases Profile.Checked.pure_ok.mp r
        refine ⟨?_, ?_⟩
        · rw [token_value ident]
          simp only [encode_array, encodeAll_cons, encodeAll_nil, ByteArray.size_append,
            ByteArray.size_empty, List.length_cons, List.length_nil, Nat.reduceAdd,
            show (head 4 4).size = 1 from rfl, show (head 4 6).size = 1 from rfl]
          omega
        · dsimp only at l
          split at l
          case' h_1 => iterate 2 obtain ⟨_, _, l⟩ := Profile.Checked.bind_ok.mp l
          case' h_2 => obtain ⟨_, _, l⟩ := Profile.Checked.bind_ok.mp l
          case h_4 => obtain ⟨_, no, _⟩ := Profile.Checked.bind_ok.mp l; cases no
          all_goals
            obtain ⟨_, _, l⟩ := Profile.Checked.bind_ok.mp l
            obtain ⟨_, ident', l⟩ := Profile.Checked.bind_ok.mp l
            cases Except.ok.inj (ident'.symm.trans ident)
            cases Profile.Checked.pure_ok.mp l
            rfl
      · cases l)
    refine ⟨rfl, rfl, ?_, ids, _, rfl, ?_⟩
    · dsimp only
      simp only [encode_array, encodeAll_cons, encodeAll_nil, ByteArray.size_append,
        ByteArray.size_empty, List.length_cons, List.length_nil, agree.2.1, Nat.reduceAdd,
        show (head 4 10).size = 1 from rfl, show (head 4 18).size = 1 from rfl]
      have := agree.1
      omega
    · simpa only [Definition.Contest.canonical, List.map_map, Function.comp_def] using agree.2.2
  · cases parsed

private def Represents (a : Contest) (c : Definition.Contest) : Prop :=
  a.id = c.shape.id ∧ a.body.size < 2 ^ 64 ∧ a.layout.size ≤ a.body.size ∧
  (∃ v, contest v = .ok a ∧ a.body = encode v) ∧
  ∃ ids rest, a.layout = encode (.array (.array ids :: rest)) ∧
    ids.map firstField = c.canonical.map (fun id => some (.text id.val : Value))

private theorem columns_eq {a b : Contest} {c d : Definition.Contest}
    (old : Represents a c) (new : Represents b d)
    (safe : requirement a (some b) ≠ .mustVoid) : c.canonical = d.canonical := by
  obtain ⟨_, size, le, ⟨v, parsed, body⟩, ids, rest, left, idsLeft⟩ := old
  obtain ⟨_, _, _, ⟨w, checked, body'⟩, ids', rest', right, idsRight⟩ := new
  have same : a.layout = b.layout := by
    by_cases eq : a.body = b.body
    · have values := encode_injective (body ▸ size : (encode v).size < 2 ^ 64)
        (body.symm.trans (eq.trans body'))
      rw [values] at parsed
      exact congrArg Contest.layout (Except.ok.inj (parsed.symm.trans checked))
    · apply Classical.byContradiction
      intro diff
      exact safe (by simp [requirement, eq, diff])
  have encoded := encode_injective (by rw [← left]; omega) (left.symm.trans (same.trans right))
  cases encoded
  have eq := idsLeft.symm.trans idsRight
  apply List.ext_getElem?; intro i
  have slot := congrArg (fun xs => xs[i]?) eq
  rw [List.getElem?_map, List.getElem?_map] at slot
  generalize c.canonical[i]? = l at slot ⊢
  generalize d.canonical[i]? = r at slot ⊢
  cases l <;> cases r <;> simp at slot ⊢
  exact Subtype.ext slot

private theorem pairs {raw : List Value} {cs : List Definition.Contest} {as : List Contest}
    {caps units candidates}
    (parsed : raw.mapM (Definition.contest caps units candidates) = .ok cs)
    (project : raw.mapM contest = .ok as)
    (small : (encodeAll raw).size < 2 ^ 64) :
    (∀ c ∈ cs, ∃ a ∈ as, Represents a c) ∧ (∀ a ∈ as, ∃ c ∈ cs, Represents a c) := by
  induction raw generalizing cs as with
  | nil => cases parsed; cases project; simp
  | cons x raw ih =>
    rw [List.mapM_cons] at parsed project
    obtain ⟨c, cv, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨cs, left, done⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨a, av, project⟩ := Profile.Checked.bind_ok.mp project
    obtain ⟨as, right, endList⟩ := Profile.Checked.bind_ok.mp project
    cases done
    cases endList
    rw [encodeAll_cons, ByteArray.size_append] at small
    obtain ⟨l, r⟩ := ih left right (by omega)
    obtain ⟨body, id, le, layout⟩ := projected cv av
    have first : Represents a c := ⟨id, by rw [body]; omega, le, ⟨x, av, body⟩, layout⟩
    constructor
    · intro y mem
      rcases List.mem_cons.mp mem with rfl | tail
      · exact ⟨_, List.mem_cons_self .., first⟩
      obtain ⟨b, listed, fields⟩ := l y tail
      exact ⟨b, List.mem_cons_of_mem _ listed, fields⟩
    · intro y mem
      rcases List.mem_cons.mp mem with rfl | tail
      · exact ⟨_, List.mem_cons_self .., first⟩
      obtain ⟨d, listed, fields⟩ := r y tail
      exact ⟨d, List.mem_cons_of_mem _ listed, fields⟩

private theorem epoch_fields {mode : Definition.Mode} (e : Epoch mode) :
    (e.checked.election.contests.map (fun c => c.shape.id)).Nodup ∧
    (∀ c ∈ e.checked.election.contests, ∃ a ∈ e.fields.contests, Represents a c) ∧
    (∀ a ∈ e.fields.contests, ∃ c ∈ e.checked.election.contests, Represents a c) := by
  have size := e.checked.bounded
  rw [e.checked.canonical] at size
  have parsed := e.checked.parsed
  have projected := e.projected
  generalize e.checked.value = raw at size parsed projected
  generalize e.checked.election = result at parsed ⊢
  generalize e.fields = fields' at projected ⊢
  unfold Definition.parse at parsed
  obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
  conv at parsed => lhs; whnf
  split at parsed
  · iterate 6 obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨⟨_, _, _⟩, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    iterate 3 obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨⟨_, _⟩, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨⟨_, _⟩, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨cs, contests, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    obtain ⟨_, unique, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    iterate 4 obtain ⟨_, _, parsed⟩ := Profile.Checked.bind_ok.mp parsed
    cases Profile.Checked.pure_ok.mp parsed
    unfold fields at projected
    dsimp only at projected
    iterate 3 obtain ⟨_, _, projected⟩ := Profile.Checked.bind_ok.mp projected
    obtain ⟨_, rawContests, done⟩ := Profile.Checked.bind_ok.mp projected
    cases Profile.Checked.pure_ok.mp done
    refine ⟨Definition.uniqueIds_nodup unique, pairs contests rawContests ?_⟩
    simp only [encode_array, encodeAll_cons, ByteArray.size_append, Authorities.maxBytes] at size
    omega
  · cases parsed

private theorem indexed {cs : List Contest} {id : Token} {c : Contest}
    (found : (index cs).get? id.val = some c) : c ∈ cs ∧ c.id = id := by
  have aux (xs : List Contest) (m : Index) (h : (xs.foldl
      (fun acc a => acc.insert a.id.val a) m)[id.val]? = some c) :
      m[id.val]? = some c ∨ c ∈ xs ∧ c.id = id := by
    induction xs generalizing m with
    | nil => exact .inl h
    | cons a xs ih =>
      rcases ih _ h with front | ⟨mem, key⟩
      · rw [Std.TreeMap.getElem?_insert] at front
        split at front
        · cases front
          exact .inr ⟨List.mem_cons_self .., Subtype.ext (by simpa using
            (by assumption : compare c.id.val id.val = .eq))⟩
        · exact .inl front
      · exact .inr ⟨List.mem_cons_of_mem _ mem, key⟩
  exact (aux cs ∅ found).resolve_left (by simp)

private theorem advance {mode : Definition.Mode} {old next : Epoch mode} {es : Effects}
    (ok : Checked old.fields next.fields es) {c : Definition.Contest}
    (inside : c ∈ old.checked.election.contests)
    (live : ∀ a, (c.shape.id, a) ∈ es → a.val ≠ "void") :
    ∃ d ∈ next.checked.election.contests, d.shape.id = c.shape.id ∧ c.canonical = d.canonical := by
  obtain ⟨a, listed, left⟩ := (epoch_fields old).2.1 _ inside
  have safe : requirement a ((index next.fields.contests).get? a.id.val) ≠ .mustVoid := by
    intro must
    obtain ⟨t, mem, v⟩ := DefinitionSelection.mandatory ok.covered listed must
    rw [left.1] at mem
    exact live _ mem v
  cases hit : (index next.fields.contests).get? a.id.val with
  | none => rw [hit] at safe; exact False.elim (safe rfl)
  | some b =>
    rw [hit] at safe
    obtain ⟨mem, key⟩ := indexed hit
    obtain ⟨d, present, right⟩ := (epoch_fields next).2.2 _ mem
    exact ⟨d, present, right.1.symm.trans (key.trans left.1), columns_eq left right safe⟩

private theorem forward {mode : Definition.Mode} {a code first} {start final : Epoch mode}
    {ids entries changes out report headers successors}
    (t : Trace a code first start ids entries changes final out report headers successors)
    {k : Nat} {epoch : Epoch mode} (atState : (start :: successors)[k]? = some epoch)
    {c : Definition.Contest} (inside : c ∈ epoch.checked.election.contests)
    (live : c.shape.id ∉ DefinitionSelection.voided (ids.length + k) report) :
    ∃ d ∈ final.checked.election.contests, d.shape.id = c.shape.id ∧ c.canonical = d.canonical := by
  induction t generalizing k epoch c with
  | done =>
    cases k with
    | zero => cases Option.some.inj atState; exact ⟨_, inside, rfl, rfl⟩
    | succ k => simp at atState
  | @amend pos old ids raw rows body definition rest final out report headers successors entry
      _ _ step _ ih =>
    have later : c.shape.id ∉ DefinitionSelection.voided (ids.length + k) report := by
      intro mem
      obtain ⟨change, member, effect⟩ := DefinitionSelection.mem_voided.mp mem
      exact live (DefinitionSelection.mem_voided.mpr ⟨change, List.mem_cons_of_mem _ member, effect⟩)
    cases k with
    | zero =>
      cases Option.some.inj atState
      obtain ⟨d, found, name, same⟩ := advance (old := old) (next := step.current) step.effects inside
        (fun act mem void => live (DefinitionSelection.mem_voided.mpr
          ⟨_, List.mem_cons_self .., by simp, act, mem, void⟩))
      have allowed : d.shape.id ∉ DefinitionSelection.voided ((ids ++ [entry.id]).length + 0) report := by
        intro mem
        obtain ⟨change, member, lt, effect⟩ := DefinitionSelection.mem_voided.mp mem
        rw [name] at effect
        simp only [List.length_append, List.length_singleton] at lt
        exact later (DefinitionSelection.mem_voided.mpr ⟨change, member, by omega, effect⟩)
      obtain ⟨z, recorded, key, eq⟩ := ih (k := 0) (epoch := step.current) rfl found allowed
      exact ⟨z, recorded, key.trans name, same.trans eq⟩
    | succ k =>
      exact ih (k := k) atState inside (by simpa [Nat.add_assoc, Nat.add_comm 1] using later)
  | header _ _ _ _ _ _ ih | skip _ _ _ _ ih => exact ih atState inside live

private theorem audit_trace {mode : Definition.Mode} {pin code : Digest} {x : DefinitionWire.Input}
    {rows : List RollPrefix.Row} {r : Result mode} {closed : Bool}
    (ok : verifyRows mode pin code x rows closed = .ok r) :
    ∃ rest, Trace r.start.checked.election.authorities code (r.ceremony.entries.length + 1)
      r.start [] rest x.changes r.view.current r.view.ids r.view.changes r.view.headers
      r.view.successors := by
  iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨_, eq, ok⟩ := Profile.Checked.bind_ok.mp ok
  rw [← Profile.Checked.pure_ok.mp eq] at ok
  obtain ⟨⟨_, _, _⟩, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  iterate 8 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  split at ok
  · iterate 3 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, scanned, ok⟩ := Profile.Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
    rw [← Profile.Checked.pure_ok.mp ok]
    exact ⟨_, scan_trace scanned⟩
  · cases ok

private theorem unique_contest {cs : List Definition.Contest} {a b : Definition.Contest}
    (unique : (cs.map (fun c => c.shape.id)).Nodup) (left : a ∈ cs) (right : b ∈ cs)
    (same : a.shape.id = b.shape.id) : a = b := by
  induction cs with
  | nil => simp at left
  | cons x xs ih =>
    rw [List.map_cons, List.nodup_cons] at unique
    rcases List.mem_cons.mp left with rfl | l <;> rcases List.mem_cons.mp right with rfl | r
    · rfl
    · exact False.elim (unique.1 (List.mem_map.mpr ⟨_, r, same.symm⟩))
    · exact False.elim (unique.1 (List.mem_map.mpr ⟨_, l, same⟩))
    · exact ih unique.2 l r

end DefinitionEffects

namespace AmendedTally
variable {pin code : Digest} {f : View .test pin code}
  {ri gi : Nat} {out : Tally.Result} {reported : SumGroups.Group × List Nat}
  {state : Nat} {epoch : Epoch .test} {c : Definition.Contest} {id : Token}

/-- A retained column still has the original option ID in the contest
    that the verifier used for this group. Display order and title strings
    are not identities. The original contest must come from the specified
    ballot state in the authenticated final timeline. -/
theorem GroupEvidence.option_at (e : GroupEvidence f.tally ri gi out reported)
    (p : DraftPresentation.Position c id)
    (atState : f.closed.audit.timeline.epochAt? state = some epoch)
    (original : c ∈ epoch.checked.election.contests)
    (named : out.contest = c.shape.id)
    (live : out.contest ∉ DefinitionSelection.voided state f.closed.audit.timeline.view.changes) :
    e.verified.grouped.contest.canonical[p.index]? = some id := by
  obtain ⟨_, trace⟩ := DefinitionEffects.audit_trace f.closed.audit.replayed
  obtain ⟨d, listed, key, columns⟩ := DefinitionEffects.forward trace (k := state) atState
    original (by simpa [named] using live)
  have same := DefinitionEffects.unique_contest
    (DefinitionEffects.epoch_fields f.closed.audit.timeline.view.current).1 listed
    (List.mem_of_find?_eq_some e.verified.grouped.declared)
    (key.trans (e.authenticated.2.2.2.1.trans named).symm)
  rw [← same, ← columns]
  have found := p.found
  rw [List.getElem?_toArray] at found
  simp [Definition.Contest.canonical, found, p.named]

/-- Specialize the numerical result to that same named column and ballot
    occurrence. The sum still requires the openings of the surrounding rows,
    the sum bound and honest guardian shares from MarkedColumn. -/
theorem View.reported_option {s : Pending.Saved} {part : Bytes} {nonce bit : Nat}
    {x y : AdmissionWire.Input} {v : AdmissionReport.Checked .test pin code x}
    {shape : ContestShape} (p : DraftPresentation.Position c id)
    (active : (AuthenticatedDraft.current v).contests.find?
      (fun t => t.shape.id == shape.id) = some c)
    (r : Pending.Checked pin code y s)
    (atState : f.closed.audit.timeline.epochAt? r.header.state.toNat = some epoch)
    (reviewed : v.timeline.view.current.raw = epoch.raw)
    (named : out.contest = shape.id)
    (live : out.contest ∉ DefinitionSelection.voided r.header.state.toNat
      f.closed.audit.timeline.view.changes)
    (included : f.IncludesMark ri out s part p.index nonce bit) :
    let timeline := f.closed.audit.timeline
    ∃ gi reported, ∃ e : GroupEvidence f.tally ri gi out reported,
      ∃ k : Nat, ∃ contribution : SumInput.Contribution, ∃ n : Nat,
        (e.verified.grouped.collected.inputs.filter
          (fun a => reported.1.cells.contains a.cell))[k]? = some contribution ∧
        contribution.ballot.position = s.position ∧ contribution.ballot.tracker = s.tracker.val ∧
        contribution.part = part ∧ e.verified.grouped.contest.canonical[p.index]? = some id ∧
        reported.2[p.index]? = some n ∧
        Tally.MarkedColumn timeline.ceremony.keys.joint
          timeline.start.checked.election.authorities.threshold.toNat
          reported.1.ballots e.matrix e.shares k p.index n bit := by
  obtain ⟨gi, reported, e, k, contribution, _, n, slot, pos, tracker, signed, _, _, total, sum⟩ :=
    included
  have left := v.timeline.view.current.checked
  have encoded := v.timeline.view.current.checked.canonical.symm.trans
    (reviewed.trans epoch.checked.canonical)
  have values := encode_injective (by
    rw [← v.timeline.view.current.checked.canonical]
    exact Nat.lt_of_le_of_lt left.bounded (by decide)) encoded
  have parsed := v.timeline.view.current.checked.parsed
  rw [values] at parsed
  have original : c ∈ epoch.checked.election.contests := by
    rw [← Except.ok.inj (parsed.symm.trans epoch.checked.parsed)]
    exact List.mem_of_find?_eq_some active
  have contest := eq_of_beq (List.find?_some
    (p := fun t : Definition.Contest => t.shape.id == shape.id) active)
  exact ⟨gi, reported, e, k, contribution, n, slot, pos, tracker, signed,
    e.option_at p atState original (named.trans contest.symm) live, total, sum⟩

end AmendedTally
end SafeVote.Format2
