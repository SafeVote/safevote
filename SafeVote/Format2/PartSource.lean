import SafeVote.Format2.SignedBallot
import SafeVote.Profile.Checked

/-! # A checked ballot part at a registered contest position

The three lists in the executable loop must stay aligned. A successful
check of the whole ballot entails a successful check at every style slot,
with that slot's signed digest and original encrypted bytes. -/

namespace SafeVote.Format2.DraftBallot
open Profile Cbor

private def loop (budget : ContestRandomness.Budget) (hb : Digest) (key : Nat)
    (shapes : List ContestShape) (refs : List (Token × Digest)) (parts : List Bytes) :
    Check Unit := do
  for shape in shapes, ref in refs, part in parts do
    ContestProof.verify shape budget hb key ref.2 part

private theorem loop_cons {budget : ContestRandomness.Budget} {hb : Digest} {key : Nat}
    {ss : List ContestShape} {rs : List (Token × Digest)} {ps : List Bytes}
    {s : ContestShape} {r : Token × Digest} {p : Bytes}
    (ok : loop budget hb key (s :: ss) (r :: rs) (p :: ps) = .ok ()) :
    ContestProof.verify s budget hb key r.2 p = .ok () ∧
    loop budget hb key ss rs ps = .ok () := by
  simp only [loop] at ok
  rw [List.forIn_cons, Profile.Checked.bind_ok] at ok
  obtain ⟨_, run, _⟩ := ok
  obtain ⟨_, first, rest⟩ := Profile.Checked.bind_ok.mp run
  change (do ContestProof.verify s budget hb key r.2 p
             pure (ForInStep.yield (rs,ps)) : Check _) = _ at first
  obtain ⟨_, verified, eq⟩ := Profile.Checked.bind_ok.mp first
  rw [← Profile.Checked.pure_ok.mp eq] at rest
  exact ⟨verified, Profile.Checked.bind_ok.mpr ⟨_, rest, rfl⟩⟩

private theorem loop_at {budget : ContestRandomness.Budget} {hb : Digest} {key : Nat}
    {shapes : List ContestShape} {refs : List (Token × Digest)} {parts : List Bytes}
    {i : Nat} {shape : ContestShape} {ref : Token × Digest} {part : Bytes}
    (ok : loop budget hb key shapes refs parts = .ok ())
    (a : shapes[i]? = some shape) (b : refs[i]? = some ref) (c : parts[i]? = some part) :
    ContestProof.verify shape budget hb key ref.2 part = .ok () := by
  induction i generalizing shapes refs parts with
  | zero =>
    cases shapes <;> cases refs <;> cases parts <;> simp_all only
      [List.getElem?_nil, List.getElem?_cons_zero, reduceCtorEq, Option.some.injEq]
    subst_vars
    exact (loop_cons ok).1
  | succ i ih =>
    cases shapes <;> cases refs <;> cases parts <;> simp only
      [List.getElem?_nil, List.getElem?_cons_succ, reduceCtorEq] at a b c
    exact ih (loop_cons ok).2 a b c

theorem checkParts_at {s : Snapshot} {budget : ContestRandomness.Budget}
    {header : BallotHeader} {parts : List Bytes}
    (ok : checkParts s budget header parts = .ok ())
    {i : Nat} {shape : ContestShape} {part : Bytes}
    (atShape : s.style.contests[i]? = some shape) (atPart : parts[i]? = some part) :
    ∃ digest, header.parts.val[i]? = some (shape.id, digest) ∧
      sha part = digest.val ∧ ContestProof.verify shape budget
        (BallotHeader.binding s.binding.amendment header).digest s.key digest part = .ok () := by
  unfold checkParts at ok
  iterate 6 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  obtain ⟨u, style, ok⟩ := Profile.Checked.bind_ok.mp ok
  cases u
  iterate 2 obtain ⟨_, _, ok⟩ := Profile.Checked.bind_ok.mp ok
  have ids := congrArg (fun l => l[i]?) (BallotPart.checkStyle_ok style).2.1
  simp only [List.getElem?_map, atShape, Option.map_some] at ids
  obtain ⟨⟨_, digest⟩, found, rfl⟩ := Option.map_eq_some_iff.mp ids
  have checked := loop_at (hb := (BallotHeader.binding s.binding.amendment header).digest)
    (key := s.key) (budget := budget) ok atShape found atPart
  exact ⟨digest, found, (ContestProof.verify_bound checked).2.1, checked⟩

end SafeVote.Format2.DraftBallot
