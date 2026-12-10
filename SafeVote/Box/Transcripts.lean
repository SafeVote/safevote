import SafeVote.Box.Soundness

/-! # The proofs an accepted record carries

`verified_recount` says which checks an accepted record passed. For the proof
checks it stops at "the code checked them". This file restates them. It
unfolds `election`, `envelope` and `decryption` down to the three private
checks `coefficient`, `checkContest` and `partialProof`, and shows that

* the election key and the slope are products of members, so their `q`-th
  powers are one,
* every ciphertext of an accepted envelope is valid and carries a selection
  proof that `bitOK` accepted, and every contest carries a contest proof,
* every factor of an accepted set of shares carries a share proof for its own
  column of the ciphertexts it was checked against.

The statements say that such a proof exists. They are about the executable
definitions themselves: no definition is copied. -/

/- `coefficient`, `checkContest` and `partialProof` are private to the files
that define them, and so are three lemmas about their `match` expressions.
The theorems below are about those very declarations. These macros let this
file name a declaration that is private to another file. Nothing is
redefined, and a name that does not exist is an error. -/

open Lean in
/-- The declaration `name` that is private to `module`. -/
local macro:max "private_decl% " module:ident name:ident : term =>
  return mkIdent
    (Name.mkNum (`_private ++ module.getId.eraseMacroScopes) 0 ++ name.getId.eraseMacroScopes)

open Lean in
/-- `unfold` for a declaration that is private to `module`. -/
local macro "unfold_private " module:ident name:ident : tactic =>
  `(tactic| unfold $(mkIdent
    (Name.mkNum (`_private ++ module.getId.eraseMacroScopes) 0 ++
      name.getId.eraseMacroScopes)):ident)

open Lean in
/-- `delta` for a declaration that is private to `module`. -/
local macro "delta_private " module:ident name:ident : tactic =>
  `(tactic| delta $(mkIdent
    (Name.mkNum (`_private ++ module.getId.eraseMacroScopes) 0 ++
      name.getId.eraseMacroScopes)):ident)

namespace SafeVote.Box
open Lean SafeVote.Profile SafeVote.Wire SafeVote.Wire.ProfileWire

local notation "coefficient" => private_decl% SafeVote.Box.Protocol SafeVote.Box.coefficient
local notation "checkContest" => private_decl% SafeVote.Box.Protocol SafeVote.Box.checkContest
local notation "partialProof" => private_decl% SafeVote.Box.Recount SafeVote.Box.partialProof

/-! ## Matches on array literals -/

private theorem pair_elim {α : Sort u} {P : α → Prop} (j : Json) (hit : Json → Json → α)
    (miss : Json → α) (onHit : ∀ a b, j = .arr #[a, b] → P (hit a b)) (onMiss : P (miss j)) :
    P ((private_decl% SafeVote.Box.Protocol SafeVote.Box.contest.match_1) (fun _ => α) j hit
      miss) :=
  (private_decl% SafeVote.Box.Protocol SafeVote.Box.pair_elim) j hit miss onHit onMiss

private theorem body_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Array Json → α) (miss : Json → α)
    (onHit : ∀ voter rev cs, j = .arr #[voter, rev, .arr cs] → P (hit voter rev cs))
    (onMiss : P (miss j)) : P (envelope.match_1 (fun _ => α) j hit miss) :=
  (private_decl% SafeVote.Box.Protocol SafeVote.Box.body_elim) j hit miss onHit onMiss

private theorem config_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Json → Json → Json → Json → Json → Json → Json → Json → α)
    (miss : Json → α)
    (onHit : ∀ a b c d e f g h i k, j = .arr #[a, b, c, d, e, f, g, h, i, k] →
      P (hit a b c d e f g h i k))
    (onMiss : P (miss j)) : P (election.match_7 (fun _ => α) j hit miss) :=
  (private_decl% SafeVote.Box.Protocol SafeVote.Box.config_elim) j hit miss onHit onMiss

private theorem share_elim {α : Sort u} {P : α → Prop} (j : Json) (hit : Json → Json → α)
    (miss : Json → α) (onHit : ∀ a b, j = .arr #[a, b] → P (hit a b)) (onMiss : P (miss j)) :
    P ((private_decl% SafeVote.Box.Recount SafeVote.Box.partialProof.match_1) (fun _ => α) j hit
      miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 2
    · obtain ⟨a, b, rfl⟩ := lit2 hs
      exact onHit a b rfl
    · have : (private_decl% SafeVote.Box.Recount SafeVote.Box.partialProof.match_1) (fun _ => α)
          (.arr elems) hit miss = miss (.arr elems) := by
        delta_private SafeVote.Box.Recount SafeVote.Box.partialProof.match_1
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

private theorem shares_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Array Json → α) (miss : Json → α)
    (onHit : ∀ id factors, j = .arr #[id, .arr factors] → P (hit id factors))
    (onMiss : P (miss j)) : P (decryptionFor.match_5 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 2
    · obtain ⟨a, b, rfl⟩ := lit2 hs
      cases b with
      | arr factors => exact onHit a factors rfl
      | _ => exact onMiss
    · have : decryptionFor.match_5 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta decryptionFor.match_5
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

private theorem guardian_elim {α : Sort u} {P : α → Prop} (j : Json)
    (hit : Json → Json → Json → α) (miss : Json → α)
    (onHit : ∀ a b c, j = .arr #[a, b, c] → P (hit a b c)) (onMiss : P (miss j)) :
    P (election.match_1 (fun _ => α) j hit miss) := by
  cases j with
  | arr elems =>
    by_cases hs : elems.size = 3
    · obtain ⟨a, b, c, rfl⟩ := lit3 hs
      exact onHit a b c rfl
    · have : election.match_1 (fun _ => α) (.arr elems) hit miss = miss (.arr elems) := by
        delta election.match_1
        exact dite_eq_right hs
      rw [this]
      exact onMiss
  | _ => exact onMiss

/-! ## The three private checks -/

/-- An accepted coefficient is a member other than one with an accepted
    knowledge proof. -/
theorem coefficient_ok {epoch : Bytes} {i j : Nat} {v : Json} {x : Nat}
    (h : coefficient epoch i j v = .ok x) : ∃ s, KnowledgeProof epoch i j x s := by
  revert h
  unfold_private SafeVote.Box.Protocol SafeVote.Box.coefficient
  refine pair_elim (α := Check Nat) (P := fun res => res = .ok x → _) v _ _ ?_
    (fun h => nomatch h)
  intro value proof _ h
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, beq_iff_eq, bne_iff_ne, ne_eq] at h
  obtain ⟨x', -, s, -, -, ⟨⟨hne, hm⟩, hv⟩, -, hc, rfl⟩ := h
  exact ⟨s, hne, hm, hv, hc⟩

/-- An accepted factor is a member with an accepted share proof. -/
theorem partialProof_ok {e : Election} {close : Bytes} {i j : Nat} {ct : Cipher} {v : Json}
    {d : Nat} (h : partialProof e close i j ct v = .ok d) : ∃ s, ShareProof e close i j ct d s := by
  revert h
  unfold_private SafeVote.Box.Recount SafeVote.Box.partialProof
  refine share_elim (α := Check Nat) (P := fun res => res = .ok d → _) v _ _ ?_
    (fun h => nomatch h)
  intro value proof _ h
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, beq_iff_eq] at h
  obtain ⟨d', -, s, -, -, ⟨hm, hv⟩, -, hc, rfl⟩ := h
  exact ⟨s, hm, hv, hc⟩

/-! ## Selections and contests -/

/-- `ct` is the ciphertext of a ballot that `bitOK` accepted under `key`. -/
def Selected (key : Nat) (ct : Cipher) : Prop := ∃ pin b, b.ct = ct ∧ bitOK pin key b = true

theorem Selected.valid {key : Nat} {ct : Cipher} (h : Selected key ct) : ct.valid = true := by
  obtain ⟨pin, b, rfl, hb⟩ := h
  exact (bitOK_iff.mp hb).1

/-- What `checkContest` establishes about the selections of one contest: each
    carries an accepted selection proof, and the list carries an accepted
    contest proof. -/
structure ContestChecked (key : Nat) (votes : List Cipher) : Prop where
  selected : ∀ ct ∈ votes, Selected key ct
  proof : ∃ statement s, ContestProof key statement votes s

/-- An accepted contest has the declared number of selections. `bitOK`
    accepted every one of them under the election key, and the contest proof
    passed for their product. -/
theorem checkContest_ok {e : Election} {scope : Bytes} {width : Nat} {j : Json}
    {checker : PublicProof.Verifier e.key} {votes : List Cipher}
    (h : checkContest e checker scope width j = .ok votes) :
    votes.length = width ∧ ContestChecked e.key votes := by
  revert h
  unfold_private SafeVote.Box.Protocol SafeVote.Box.checkContest
  refine pair_elim (α := Check (List Cipher)) (P := fun res => res = .ok votes → _) j _ _ ?_
    (fun h => nomatch h)
  intro encoded proof _ h
  simp only [bind_ok, require_ok, pure_ok, beq_iff_eq] at h
  obtain ⟨bits, -, -, hlen, r, hloop, s, -, -, hvalid, -, hc, rfl⟩ := h
  have hall : ∀ b ∈ bits, ∃ pin, bitOK pin e.key b = true := by
    refine forIn_ok (f := _)
      (inv := fun (rest : List Ballot) (rg : Std.Legacy.Range) =>
        rg.stop - rg.start = rest.length ∧ rg.step = 1 ∧
          ((∀ b ∈ rest, ∃ pin, bitOK pin e.key b = true) →
            ∀ b ∈ bits, ∃ pin, bitOK pin e.key b = true))
      (post := fun _ => ∀ b ∈ bits, ∃ pin, bitOK pin e.key b = true) ?_ ?_ bits _ r ?_ hloop
    · intro b rest rg out hinv hr
      obtain ⟨hrg, hstep, hrest⟩ := hinv
      simp only [List.length_cons] at hrg
      have hnext : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
        ite_eq_left (by omega)
      rw [hnext] at hr
      dsimp only at hr
      simp only [bind_ok, require_ok, pure_ok] at hr
      obtain ⟨-, hbit, rfl⟩ := hr
      refine ⟨by show rg.stop - (rg.start + rg.step) = rest.length; omega, hstep, ?_⟩
      intro hall
      refine hrest (fun b' hb' => ?_)
      rcases List.mem_cons.mp hb' with rfl | hmem
      · rw [checker.agrees] at hbit
        exact ⟨_, hbit⟩
      · exact hall b' hmem
    · intro rg hinv
      exact hinv.2.2 (fun b hb => absurd hb List.not_mem_nil)
    · exact ⟨by show width - 0 = bits.length; omega, rfl, id⟩
  refine ⟨by simpa using hlen, ⟨?_, ⟨_, s, hvalid, hc⟩⟩⟩
  intro ct hct
  obtain ⟨b, hb, rfl⟩ := List.mem_map.mp hct
  obtain ⟨pin, hpin⟩ := hall b hb
  exact ⟨pin, b, rfl, hpin⟩

/-- Shared by local unsigned drafts and signed envelopes. Each group passes
    the selection and contest checks under the pinned election key, and the
    returned list follows the declared widths and contest order. -/
theorem checkContests_checked {e : Election} {key : Bytes} {version : Nat} {cs : Array Json}
    {votes : List Cipher} (h : checkContests e key version cs = .ok votes) :
    ∃ groups : List (List Cipher), votes = groups.flatten ∧
      groups.map List.length = e.widths ∧ ∀ group ∈ groups, ContestChecked e.key group := by
  simp only [checkContests, bind_ok, require_ok, pure_ok, Bool.and_eq_true, beq_iff_eq] at h
  obtain ⟨_, ⟨_, hshape⟩, out, hloop, rfl⟩ := h
  rw [← Array.forIn_toList] at hloop
  have hlen : cs.toList.length = e.widths.length := by simpa using hshape
  refine forIn_ok (f := _)
    (inv := fun (rest : List Json) (s : Array Cipher × List Nat × Std.Legacy.Range) =>
      s.2.1.length = rest.length ∧ s.2.2.stop - s.2.2.start = rest.length ∧ s.2.2.step = 1 ∧
      ∃ groups : List (List Cipher), s.1.toList = groups.flatten ∧
        groups.map List.length ++ s.2.1 = e.widths ∧ ∀ group ∈ groups, ContestChecked e.key group)
    (post := fun s => ∃ groups : List (List Cipher), s.1.toList = groups.flatten ∧
      groups.map List.length = e.widths ∧ ∀ group ∈ groups, ContestChecked e.key group)
    ?_ ?_ cs.toList _ out ?_ hloop
  · intro c rest s r hinv hr
    obtain ⟨votes, ws, rg⟩ := s
    obtain ⟨hws, hrg, hstep, groups, hflat, hwidths, hgood⟩ := hinv
    simp only [List.length_cons] at hws hrg hstep hflat hwidths hr
    cases ws with
    | nil => simp at hws
    | cons w ws =>
      have hnext : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
        ite_eq_left (by omega)
      rw [hnext] at hr
      dsimp only at hr
      rw [show Std.Stream.next? (w :: ws) = some (w, ws) from rfl] at hr
      dsimp only at hr
      simp only [bind_ok, pure_ok] at hr
      obtain ⟨vs, hvs, rfl⟩ := hr
      obtain ⟨hvlen, hvgood⟩ := checkContest_ok hvs
      refine ⟨by simpa using hws, by show rg.stop - (rg.start + rg.step) = rest.length; omega,
        hstep, groups ++ [vs], ?_, ?_, ?_⟩
      · simp [hflat]
      · simp [hvlen, ← hwidths]
      · intro group hgroup
        rcases List.mem_append.mp hgroup with hg | hg
        · exact hgood group hg
        · rw [List.mem_singleton.mp hg]
          exact hvgood
  · intro s hinv
    obtain ⟨votes, ws, rg⟩ := s
    obtain ⟨hws, -, -, groups, hflat, hwidths, hgood⟩ := hinv
    cases ws with
    | nil => exact ⟨groups, hflat, by simpa using hwidths, hgood⟩
    | cons w ws => simp at hws
  · refine ⟨hlen.symm, ?_, rfl, [], ?_, ?_, ?_⟩
    · show cs.size - 0 = cs.toList.length
      simp
    · rfl
    · rfl
    · intro group hgroup
      simp at hgroup

/-- The ciphertexts of an accepted envelope are the selections of its
    contests, one group per declared contest and in that order. Every group
    passed `checkContest` under the election key. -/
theorem envelope_checked {e : Election} {j : Json} {a : Envelope} (h : envelope e j = .ok a) :
    ∃ groups : List (List Cipher), a.votes = groups.flatten ∧
      groups.map List.length = e.widths ∧ ∀ group ∈ groups, ContestChecked e.key group := by
  revert h
  unfold envelope
  refine pair_elim (α := Check Envelope) (P := fun res => res = .ok a → _) j _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro body sig hj
  refine body_elim (α := Check Envelope) (P := fun res => res = .ok a → _) body _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro voter rev cs hbody h
  subst hbody
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq] at h
  obtain ⟨_, -, _, -, -, -, _, -, -, -, _, checked, rfl⟩ := h
  exact checkContests_checked checked

/-- Every ciphertext of an accepted envelope carries a selection proof that
    `bitOK` accepted under the election key. -/
theorem envelope_selected {e : Election} {j : Json} {a : Envelope} (h : envelope e j = .ok a) :
    ∀ ct ∈ a.votes, Selected e.key ct := by
  obtain ⟨groups, hvotes, -, hgood⟩ := envelope_checked h
  intro ct hct
  rw [hvotes] at hct
  obtain ⟨group, hgroup, hmem⟩ := List.mem_flatten.mp hct
  exact (hgood group hgroup).selected ct hmem

/-! ## Shares -/

/-- An accepted set of shares names a guardian from one to three. Each factor
    carries an accepted share proof for the ciphertext in its own column and
    for the close of this board. -/
theorem decryption_ok {b : Board} {cts : List Cipher} {j : Json} {i : Nat} {ds : List Nat}
    (h : decryption b cts j = .ok (i, ds)) :
    1 ≤ i ∧ i ≤ 3 ∧ ∀ (k d : Nat), ds[k]? = some d →
      ∃ ct s, cts[k]? = some ct ∧ ShareProof b.e b.close i k ct d s := by
  revert h
  unfold decryption decryptionFor
  refine shares_elim (α := Check (Nat × List Nat)) (P := fun res => res = .ok (i, ds) → _) j _ _
    ?_ (fun h => nomatch h)
  intro id factors _ h
  simp only [bind_ok, require_ok, pure_ok, Bool.and_eq_true, decide_eq_true_eq, beq_iff_eq,
    Prod.mk.injEq] at h
  obtain ⟨i', -, -, ⟨⟨h1, h3⟩, -⟩, out, hloop, rfl, rfl⟩ := h
  refine ⟨h1, h3, ?_⟩
  refine forIn_ok (f := _)
    (inv := fun (rest : List Cipher) (s : Array Nat × Subarray Json × Std.Legacy.Range) =>
      rest = cts.drop s.1.size ∧ s.2.2.start = s.1.size ∧ s.2.2.step = 1 ∧
      ∀ (k d : Nat), s.1.toList[k]? = some d →
        ∃ ct s', cts[k]? = some ct ∧ ShareProof b.e b.close i' k ct d s')
    (post := fun s => ∀ (k d : Nat), s.1.toList[k]? = some d →
      ∃ ct s', cts[k]? = some ct ∧ ShareProof b.e b.close i' k ct d s')
    ?_ ?_ cts _ out ?_ hloop
  · intro ct rest s r hinv hr
    obtain ⟨ds, sub, rg⟩ := s
    obtain ⟨hdrop, hstart, hstep, hproofs⟩ := hinv
    dsimp only at hdrop hstart hstep hproofs hr
    by_cases hlt : rg.start < rg.stop
    · have hnext : Std.Stream.next? rg = some (rg.start, { rg with start := rg.start + rg.step }) :=
        ite_eq_left hlt
      rw [hnext] at hr
      dsimp only at hr
      cases hsub : Std.Stream.next? sub with
      | none =>
        rw [hsub] at hr
        simp only [pure_ok] at hr
        subst hr
        exact hproofs
      | some val =>
        obtain ⟨factor, sub'⟩ := val
        rw [hsub] at hr
        dsimp only at hr
        simp only [bind_ok, pure_ok] at hr
        obtain ⟨d, hd, rfl⟩ := hr
        obtain ⟨s', hproof⟩ := partialProof_ok hd
        have hct : cts[ds.size]? = some ct := by
          have := List.getElem?_drop (xs := cts) (i := ds.size) (j := 0)
          rw [← hdrop] at this
          simpa using this.symm
        refine ⟨?_, by simp [hstart, hstep], hstep, ?_⟩
        · have := congrArg List.tail hdrop
          simpa using this
        · intro k d' hk
          simp only [Array.toList_push] at hk
          by_cases hkl : k < ds.size
          · rw [List.getElem?_append_left (by simpa using hkl)] at hk
            exact hproofs k d' hk
          · have hk' : k = ds.size := by
              rcases Nat.lt_or_ge ds.size k with hgt | hle
              · rw [List.getElem?_eq_none (by simp; omega)] at hk
                cases hk
              · omega
            subst hk'
            rw [List.getElem?_append_right (by simp)] at hk
            simp only [Array.length_toList, Nat.sub_self, List.getElem?_cons_zero,
              Option.some.injEq] at hk
            subst hk
            exact ⟨ct, s', hct, hstart ▸ hproof⟩
    · have hnext : Std.Stream.next? rg = none := ite_eq_right hlt
      rw [hnext] at hr
      simp only [pure_ok] at hr
      subst hr
      exact hproofs
  · intro s hinv
    exact hinv.2.2.2
  · refine ⟨rfl, rfl, rfl, ?_⟩
    intro k d hk
    simp at hk

/-! ## The election key -/

/-- What `election` establishes about the election key `a` and the slope `b`:
    each is the product of coefficients that passed `coefficient` under the
    election's epoch, the key from the constant coefficients and the slope
    from the linear ones. -/
def Combined (epoch : Bytes) (a b : Nat) : Prop :=
  ∃ xs ys : List Nat, a = xs.foldl mul 1 ∧ b = ys.foldl mul 1 ∧
    (∀ x ∈ xs, ∃ i s, KnowledgeProof epoch i 0 x s) ∧
    (∀ y ∈ ys, ∃ i s, KnowledgeProof epoch i 1 y s)

/-- The election key and the slope of an accepted configuration are products
    of guardian coefficients, each a member with an accepted knowledge proof. -/
theorem election_keys {expected : Bytes} {config : Json} {e : Election}
    (h : election expected config = .ok e) : ∃ epoch, Combined epoch e.key e.slope := by
  revert h
  unfold election
  refine config_elim (α := Check Election) (P := fun res => res = .ok e → _) config _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro epoch title cs t0 t1 n roll gs key ws _ h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨epoch', -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨contests, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨start, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨stop, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨eligible, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨intake, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨witnesses, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  cases gs with
  | arr guardians =>
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨out, hloop, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨commitment, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [pure_ok] at h
    subst h
    rw [← Array.forIn_toList] at hloop
    refine ⟨epoch', ?_⟩
    refine forIn_ok (f := _)
      (inv := fun (_ : List Json) (s : Nat × Nat × List Nat × List Bytes × Std.Legacy.Range) =>
        Combined epoch' s.1 s.2.1)
      (post := fun s => Combined epoch' s.1 s.2.1) ?_ (fun _ hinv => hinv) guardians.toList _ out
      ?_ hloop
    · intro guardian rest s r hinv hr
      obtain ⟨a, b, seen, transport, rg⟩ := s
      dsimp only at hinv hr
      cases hnx : Std.Stream.next? rg with
      | none =>
        rw [hnx] at hr
        simp only [pure_ok] at hr
        subst hr
        exact hinv
      | some val =>
        obtain ⟨i, rg'⟩ := val
        rw [hnx] at hr
        dsimp only at hr
        revert hr
        refine guardian_elim (α := Check _) (P := fun res => res = .ok r → _) guardian _ _ ?_ ?_
        · intro k l delivery _ hr
          simp only [bind_ok, pure_ok] at hr
          obtain ⟨_, -, x, hx, y, hy, rfl⟩ := hr
          obtain ⟨sx, hkx⟩ := coefficient_ok hx
          obtain ⟨sy, hky⟩ := coefficient_ok hy
          obtain ⟨xs, ys, ha, hb, hxs, hys⟩ := hinv
          refine ⟨xs ++ [x], ys ++ [y], ?_, ?_, ?_, ?_⟩
          · simp [List.foldl_append, ha]
          · simp [List.foldl_append, hb]
          · intro x' hx'
            rcases List.mem_append.mp hx' with hmem | hmem
            · exact hxs x' hmem
            · rw [List.mem_singleton.mp hmem]
              exact ⟨i, sx, hkx⟩
          · intro y' hy'
            rcases List.mem_append.mp hy' with hmem | hmem
            · exact hys y' hmem
            · rw [List.mem_singleton.mp hmem]
              exact ⟨i, sy, hky⟩
        · intro hr
          simp only [bind_ok] at hr
          obtain ⟨_, hthrow, _⟩ := hr
          exact absurd hthrow throw_ne_ok
    · exact ⟨[], [], rfl, rfl, fun _ hx => absurd hx List.not_mem_nil,
        fun _ hy => absurd hy List.not_mem_nil⟩
  | _ => exact absurd h throw_ne_ok

private theorem foldl_mul_member {xs : List Nat} (h : ∀ x ∈ xs, member x = true) :
    ∀ a : Nat, a < p → power a q = 1 →
      xs.foldl mul a < p ∧ power (xs.foldl mul a) q = 1 := by
  induction xs with
  | nil => exact fun a ha hq => ⟨ha, hq⟩
  | cons x xs ih =>
    intro a _ hq
    exact ih (fun y hy => h y (List.mem_cons_of_mem _ hy)) _ (mul_lt _ _)
      (mul_order hq (member_iff.mp (h x (List.mem_cons_self ..))).2.2)

/-- The election key and the slope of an accepted configuration are members:
    residues modulo `p` whose `q`-th power is one. This is the fact about the
    key that the selection, contest and share proofs need. It holds because
    `coefficient` checks `member` for every coefficient. -/
theorem election_members {expected : Bytes} {config : Json} {e : Election}
    (h : election expected config = .ok e) : member e.key = true ∧ member e.slope = true := by
  obtain ⟨epoch, xs, ys, ha, hb, hxs, hys⟩ := election_keys h
  have hx := foldl_mul_member (xs := xs)
    (fun x hx => by obtain ⟨_, _, hk⟩ := hxs x hx; exact hk.member) 1 one_lt_p (one_power q)
  have hy := foldl_mul_member (xs := ys)
    (fun y hy => by obtain ⟨_, _, hk⟩ := hys y hy; exact hk.member) 1 one_lt_p (one_power q)
  rw [← ha] at hx
  rw [← hb] at hy
  exact ⟨member_iff.mpr ⟨pos_of_order hx.2, hx.1, hx.2⟩,
    member_iff.mpr ⟨pos_of_order hy.2, hy.1, hy.2⟩⟩

/-- An accepted configuration declares at most 128 tally columns in total, so
    every contest has at most 128 selections. -/
theorem election_widths {expected : Bytes} {config : Json} {e : Election}
    (h : election expected config = .ok e) : e.widths.sum ≤ 128 := by
  revert h
  unfold election
  refine config_elim (α := Check Election) (P := fun res => res = .ok e → _) config _ _ ?_
    (fun h => absurd h throw_ne_ok)
  intro epoch title cs t0 t1 n roll gs key ws _ h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨epoch', -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨contests, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, hwidths, h⟩ := h
  rw [bind_ok] at h; obtain ⟨start, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨stop, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨eligible, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨intake, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨witnesses, -, h⟩ := h
  rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
  cases gs with
  | arr guardians =>
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨out, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨commitment, -, h⟩ := h
    rw [bind_ok] at h; obtain ⟨_, -, h⟩ := h
    rw [pure_ok] at h
    subst h
    simp only [require_ok, Bool.and_eq_true, decide_eq_true_eq] at hwidths
    exact hwidths.1.2
  | _ => exact absurd h throw_ne_ok

end SafeVote.Box
