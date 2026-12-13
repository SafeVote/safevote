import SafeVote.Format2.OpenBlockPosition
import SafeVote.Format2.ChoiceDefinition

namespace SafeVote.Format2.OpenDecrypt
open Profile
variable {caps mode pin raw code base} {d : Definition.Checked caps mode pin raw}
  {v : Lifecycle.Checked d code base}

private theorem mapped_source {α β : Type} {f : α → Check β} {xs : List α} {ys : List β}
    (ok : xs.mapM f = .ok ys) {y : β} (hy : y ∈ ys) : ∃ x ∈ xs, f x = .ok y := by
  obtain ⟨i, present⟩ := List.mem_iff_getElem?.mp hy
  obtain ⟨len, each⟩ := ContestProof.traversal ok
  obtain ⟨lt, _⟩ := List.getElem?_eq_some_iff.mp present
  rw [len] at lt
  obtain ⟨_, atI, read⟩ := each (List.getElem?_eq_getElem lt)
  cases Option.some.inj (atI.symm.trans present)
  exact ⟨_, List.getElem_mem lt, read⟩

/-- Group membership and per-unit lookup only select contests already read from the
    authenticated definition. Equality here includes the entire contest, including text layout. -/
theorem derived_contests {plans : List MixInput.Prepared} (ok : MixInput.derive v = .ok plans) :
    ∀ p ∈ plans, ∀ c ∈ p.contests, c ∈ d.election.contests := by
  intro p hp c hc
  unfold MixInput.derive at ok
  obtain ⟨batches, grouped, rest⟩ := Checked.bind_ok.mp ok
  cases Checked.pure_ok.mp rest
  obtain ⟨batch, inBatches, inBatch⟩ := List.mem_flatten.mp hp
  obtain ⟨g, _, groupOK⟩ := mapped_source grouped inBatches
  unfold MixInput.deriveGroup at groupOK
  obtain ⟨_, _, groupOK⟩ := Checked.bind_ok.mp groupOK
  obtain ⟨ss, selected, groupOK⟩ := Checked.bind_ok.mp groupOK
  obtain ⟨_, _, prep⟩ := mapped_source groupOK inBatch
  unfold MixInput.prepare at prep
  obtain ⟨cs, lookedUp, prep⟩ := Checked.bind_ok.mp prep
  iterate 3 obtain ⟨_, _, prep⟩ := Checked.bind_ok.mp prep
  cases Checked.pure_ok.mp prep
  obtain ⟨s, hs, eq⟩ := List.mem_map.mp hc
  obtain ⟨_, _, found⟩ := mapped_source lookedUp hs
  unfold MixInput.lookup at found
  split at found
  next here =>
    cases found
    obtain ⟨declared, listed, checked⟩ := mapped_source selected (List.mem_of_find?_eq_some here)
    obtain ⟨_, _, checked⟩ := Checked.bind_ok.mp checked
    obtain ⟨_, _, checked⟩ := Checked.bind_ok.mp checked
    cases Checked.pure_ok.mp checked
    subst c
    exact (List.mem_filter.mp (List.mem_filter.mp listed).1).1
  next => cases found

theorem contest_ids_nodup (d : Definition.Checked caps mode pin raw) :
    (d.election.contests.map (fun c => c.shape.id)).Nodup := by
  have ok := d.parsed
  unfold Definition.parse at ok
  obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
  conv at ok => lhs; whnf
  split at ok
  · iterate 6 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    iterate 3 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨⟨_, _⟩, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    obtain ⟨_, unique, ok⟩ := Checked.bind_ok.mp ok
    iterate 4 obtain ⟨_, _, ok⟩ := Checked.bind_ok.mp ok
    rw [← Checked.pure_ok.mp ok]
    exact Definition.uniqueIds_nodup unique
  · cases ok

theorem contest_eq_of_id (d : Definition.Checked caps mode pin raw) {a b : Definition.Contest}
    (left : a ∈ d.election.contests) (right : b ∈ d.election.contests)
    (same : a.shape.id = b.shape.id) : a = b := by
  obtain ⟨i, ai⟩ := List.mem_iff_getElem?.mp left
  obtain ⟨j, bj⟩ := List.mem_iff_getElem?.mp right
  have hi := (List.getElem?_eq_some_iff.mp ai).1
  have unique := contest_ids_nodup d
  have ij := List.Nodup.getElem?_inj (by simpa using hi) unique (j := j)
  have h : i = j := ij.mp (by simp [List.getElem?_map, ai, bj, same])
  exact Option.some.inj (ai.symm.trans (h ▸ bj))

end SafeVote.Format2.OpenDecrypt
