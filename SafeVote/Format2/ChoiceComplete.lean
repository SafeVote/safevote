import SafeVote.Format2.ChoiceBounds
import SafeVote.Format2.PrepareComplete
import SafeVote.Format2.PreparedStatement

/-! # From resolved names to a complete reviewed ballot

The election and the selected style must pass the workload checks. The
per-contest draws must avoid the zero values rejected by the preparer.
No assumption of successful encryption or public verification is needed. -/

namespace SafeVote.Format2.DraftChoices
open Profile ContestRandomness

private theorem map_exists {α β : Type} (xs : List α) (f : α → Check β)
    (each : ∀ x ∈ xs, ∃ y, f x = .ok y) :
    ∃ ys, xs.mapM f = .ok ys := by
  induction xs with
  | nil => exact ⟨[], rfl⟩
  | cons x xs ih =>
    obtain ⟨y, hy⟩ := each x (by simp)
    obtain ⟨ys, rest⟩ := ih (fun z h => each z (List.mem_cons_of_mem _ h))
    exact ⟨y :: ys, by simp only [List.mapM_cons, hy, rest, Bind.bind, Except.bind, pure, Except.pure]⟩

variable {pin code handle : Digest} {x : AdmissionWire.Input} {credential raw : Bytes}
    {v : AdmissionReport.Checked .test pin code x false}
    {a : AuthenticatedDraft.Authorized v handle credential}

/-- Sealing succeeds on every row in the authenticated style, in order. -/
theorem Mapped.prepare_exists (m : Mapped a raw) (seed : Nonce.Seed)
    (ready : DraftBallot.allowed a.snapshot Audit.work = .ok ())
    (safe : ∀ shape ∈ a.snapshot.style.contests,
      SafeDraws ⟨seed, a.snapshot.binding.digest, shape.id⟩ shape) :
    ∃ d, AuthenticatedDraft.prepare a seed m.marks = .ok d := by
  obtain ⟨parts, sealed⟩ := map_exists (a.snapshot.style.contests.zip m.marks)
    (fun (shape, marks) => ContestProof.sealPart shape Audit.work a.snapshot.binding.digest
      a.snapshot.key seed marks) (by
      rintro ⟨shape, marks⟩ present
      obtain ⟨i, both⟩ := List.mem_iff_getElem?.mp present
      obtain ⟨atShape, atMarks⟩ := List.getElem?_zip_eq_some.mp both
      have mem := List.mem_of_getElem? atShape
      obtain ⟨width, valid, limit⟩ := m.valid atShape atMarks
      exact ContestProof.sealPart_exists (a.contestFits ready mem)
        v.timeline.ceremony.keys.member v.timeline.ceremony.keys.nontrivial (safe shape mem)
        width valid limit)
  obtain ⟨d, prepared, _⟩ := DraftBallot.prepare_from_seals
    (seed := seed) (by decide) ready m.aligned.length sealed
  exact ⟨d, prepared⟩

/-- For a mapped ballot the only remaining preconditions are the snapshot
    checks and nonzero derivations. Neither depends on the selected marks. -/
theorem Mapped.prepare_iff (m : Mapped a raw) (seed : Nonce.Seed) :
    (∃ d, AuthenticatedDraft.prepare a seed m.marks = .ok d) ↔
    DraftBallot.allowed a.snapshot Audit.work = .ok () ∧
      ∀ shape ∈ a.snapshot.style.contests,
        SafeDraws ⟨seed, a.snapshot.binding.digest, shape.id⟩ shape := by
  refine ⟨?_, fun ⟨ready, safe⟩ => m.prepare_exists seed ready safe⟩
  rintro ⟨d, ok⟩
  have steps := ok
  unfold AuthenticatedDraft.prepare DraftBallot.prepare at steps
  obtain ⟨u, ready, _⟩ := Profile.Checked.bind_ok.mp steps
  cases u
  refine ⟨ready, ?_⟩
  intro shape mem
  obtain ⟨i, here⟩ := List.mem_iff_getElem?.mp mem
  obtain ⟨hi, _⟩ := List.getElem?_eq_some_iff.mp here
  have within : i < m.marks.length := m.aligned.length.symm ▸ hi
  have atRow : (a.snapshot.style.contests.zip m.marks)[i]? = some (shape, m.marks[i]) :=
    List.getElem?_zip_eq_some.mpr ⟨here, List.getElem?_eq_getElem within⟩
  obtain ⟨part, made, _⟩ := DraftBallot.prepared_at (s := a.snapshot) (seed := seed)
    (budget := Audit.work) (marks := m.marks) ok atRow
  obtain ⟨_, _, _, draws, _⟩ := ContestProof.sealPart_fields made
  exact prepare_safe draws

/-- Changing a valid selection cannot turn preparation success into
    refusal for the same account and seed. This is not a timing claim. -/
theorem Mapped.same_availability {other : Bytes} (m : Mapped a raw) (n : Mapped a other)
    (seed : Nonce.Seed) :
    (∃ d, AuthenticatedDraft.prepare a seed m.marks = .ok d) ↔
    (∃ d, AuthenticatedDraft.prepare a seed n.marks = .ok d) :=
  (m.prepare_iff seed).trans (n.prepare_iff seed).symm

/-- Successful authorization and resolution fix a review *before* any
    signature or runtime token is supplied. With the same verified report,
    completion of that review is equivalent to signature acceptance. -/
theorem Mapped.review_exists (m : Mapped a raw) (seed : Nonce.Seed)
    (authorized : AuthenticatedDraft.authorize v handle credential = .ok a)
    (ready : DraftBallot.allowed a.snapshot Audit.work = .ok ())
    (safe : ∀ shape ∈ a.snapshot.style.contests,
      SafeDraws ⟨seed, a.snapshot.binding.digest, shape.id⟩ shape) :
    ∃ d, AuthenticatedDraft.prepare a seed m.marks = .ok d ∧
      (∀ w, ∃ r, (DraftSession.beginAuthorized a seed m.marks w).val = .ok r ∧
        DraftSession.StoredReview a d w (DraftSession.beginAuthorized a seed m.marks w).state r) ∧
      ∀ (t : DraftSession.Token) (w : Void IO.RealWorld) (definition election evidence signature : Bytes),
        DraftSession.TookReview (a := a) t w d →
        DefinitionReport.digest definition = .ok pin →
        DefinitionReport.digest election = .ok code →
        AdmissionWire.read evidence = .ok x →
        AdmissionReport.verify .test pin code x = .ok v →
        ((∃ c, (DraftSession.finishFrom t definition election evidence signature w).val = .ok c) ↔
          Sig.verify (.composite SignedBallot.algorithm) a.credential.pub.val
            (DraftBallot.signingInput d) signature SignedBallot.context = true) := by
  obtain ⟨d, prepared⟩ := m.prepare_exists seed ready safe
  refine ⟨d, prepared, DraftSession.begin_stores prepared, ?_⟩
  intro t w definition election evidence signature taken pinned coded packet verified
  exact DraftSession.replay_iff authorized prepared taken pinned coded packet verified

variable {m : Mapped a raw}

/-- Successful choice resolution delegates the entire action, including
    its runtime state transition, to the authorized review of those marks. -/
theorem beginReview_resolved (seed : Nonce.Seed) (resolved : resolve a raw = .ok m) :
    beginReview a seed raw = DraftSession.beginAuthorized a seed m.marks := by
  unfold beginReview
  rw [resolved]

/-- Refusal before preparation returns the same error in the original world. -/
theorem beginReview_refused (seed : Nonce.Seed) {e : String}
    (refused : resolve a raw = .error e) (w : Void IO.RealWorld) :
    beginReview a seed raw w = ⟨.error e, w⟩ := by
  unfold beginReview
  rw [refused]
  rfl

/-- A refusal at either stage leaves the input world unchanged. -/
theorem beginReview_error (seed : Nonce.Seed) (w : Void IO.RealWorld) {e : String}
    (failed : (beginReview a seed raw w).val = .error e) :
    beginReview a seed raw w = ⟨.error e, w⟩ := by
  cases resolved : resolve a raw with
  | error err =>
    rewrite [beginReview_refused seed resolved] at failed ⊢
    cases failed
    rfl
  | ok mapped =>
    rewrite [beginReview_resolved seed resolved] at failed ⊢
    cases prepared : AuthenticatedDraft.prepare a seed mapped.marks with
    | error err =>
      rewrite [DraftSession.begin_refused prepared] at failed ⊢
      cases failed
      rfl
    | ok d =>
      obtain ⟨r, ok, _⟩ := DraftSession.begin_stores prepared w
      exact nomatch ok.symm.trans failed

/-- The actual named-choice review succeeds exactly on resolved inputs
    that pass the public snapshot guards and nonzero draw policy. -/
theorem beginReview_iff (a : AuthenticatedDraft.Authorized v handle credential)
    (seed : Nonce.Seed) (raw : Bytes) (w : Void IO.RealWorld) :
    (∃ r, (beginReview a seed raw w).val = .ok r) ↔
    (∃ m, resolve a raw = .ok m) ∧ DraftBallot.allowed a.snapshot Audit.work = .ok () ∧
      ∀ shape ∈ a.snapshot.style.contests,
        SafeDraws ⟨seed, a.snapshot.binding.digest, shape.id⟩ shape := by
  constructor
  · rintro ⟨r, ok⟩
    cases resolved : resolve a raw with
    | error err =>
      rewrite [beginReview_refused seed resolved] at ok
      cases ok
    | ok mapped =>
      rewrite [beginReview_resolved seed resolved] at ok
      refine ⟨⟨mapped, rfl⟩, (mapped.prepare_iff seed).mp ?_⟩
      cases prepared : AuthenticatedDraft.prepare a seed mapped.marks with
      | error err =>
        rewrite [DraftSession.begin_refused prepared] at ok
        cases ok
      | ok d => exact ⟨d, rfl⟩
  · rintro ⟨⟨mapped, resolved⟩, ready, safe⟩
    obtain ⟨d, prepared⟩ := mapped.prepare_exists seed ready safe
    obtain ⟨r, ok, _⟩ := DraftSession.begin_stores prepared w
    rewrite [beginReview_resolved seed resolved]
    exact ⟨r, ok⟩

end SafeVote.Format2.DraftChoices
