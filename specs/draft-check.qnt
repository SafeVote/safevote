// §11.1, one voter and two fresh draft seeds. A number names a seed for its
// whole lifetime. Each seed has two possible committed byte strings: the
// encryption of the displayed marks, or an encryption of different marks.
// Exact recomputation, fresh random generation and the signature are abstract.
module draftCheck {
  pure val seeds = Set(1, 2)
  pure def expected(seed: int): int = 2 * seed
  // Histories let invariants observe retired drafts; they do not model storage
  // of a seed or choices. Only the current phase can authorize a key call.
  type State = {
    phase: str, current: int, sealed: int -> int,
    challenged: Set[int], signRequests: Set[int], signed: Set[int], cast: Set[int],
    matched: Set[int], mismatched: Set[int], cancelled: Set[int], completions: int -> int,
  }
  var s: State
  action init = s' = {
    phase: "idle", current: 0, sealed: Map(1 -> 0, 2 -> 0),
    challenged: Set(), signRequests: Set(), signed: Set(), cast: Set(),
    matched: Set(), mismatched: Set(), cancelled: Set(), completions: Map(1 -> 0, 2 -> 0),
  }

  // Reserve the fresh seed before starting asynchronous encryption. A cancelled
  // job can still deliver its result, but its identifier can never be current again.
  action begin(seed: int): bool = s' =
    if (s.phase == "idle" and seeds.contains(seed) and seed == s.current + 1)
      { ...s, phase: "sealing", current: seed } else s
  action sealedReply(seed: int, honest: bool): bool = s' =
    if (s.phase == "sealing" and seed == s.current)
      { ...s, phase: "review", sealed: s.sealed.set(seed, expected(seed) + (if (honest) 0 else 1)) }
    else s
  action choose(seed: int, challenge: bool): bool = s' =
    if (s.phase != "review" or seed != s.current) s
    else if (challenge) { ...s, phase: "checking", challenged: s.challenged.union(Set(seed)) }
    else { ...s, phase: "signing", signRequests: s.signRequests.union(Set(seed)) }

  // The checker discards the draft after either outcome. The signing callback
  // must identify both the pending job and the exact bytes it was asked to sign.
  action checkedReply(seed: int): bool = s' =
    if (s.phase != "checking" or seed != s.current) s else {
      ...s, phase: "idle", completions: s.completions.set(seed, s.completions.get(seed) + 1),
      matched: if (s.sealed.get(seed) == expected(seed)) s.matched.union(Set(seed)) else s.matched,
      mismatched: if (s.sealed.get(seed) != expected(seed)) s.mismatched.union(Set(seed)) else s.mismatched,
    }
  action signedReply(seed: int, bytes: int): bool = s' =
    if (s.phase == "signing" and seed == s.current and bytes == s.sealed.get(seed))
      { ...s, phase: "signed", completions: s.completions.set(seed, s.completions.get(seed) + 1),
        signed: s.signed.union(Set(seed)) }
    else s
  action castDraft(seed: int): bool = s' =
    if (s.phase == "signed" and seed == s.current)
      { ...s, phase: "cast", cast: s.cast.union(Set(seed)) } else s
  action cancel = s' =
    if (Set("sealing", "review", "checking", "signing").contains(s.phase))
      { ...s, phase: "idle", cancelled: s.cancelled.union(Set(s.current)) }
    else s

  action step = {
    nondet seed = seeds.oneOf()
    nondet honest = Bool.oneOf()
    any { begin(seed), sealedReply(seed, honest), choose(seed, honest), checkedReply(seed),
      signedReply(seed, expected(seed) + (if (honest) 0 else 1)), castDraft(seed), cancel }
  }
  invariant committedBeforeChoice = s.challenged.union(s.signRequests).forall(i => s.sealed.get(i) != 0)
  invariant oneCompletion = seeds.forall(i => s.completions.get(i) <= 1)
  invariant exclusiveChoice = s.challenged.intersect(s.signRequests) == Set() and
    s.signed.subseteq(s.signRequests) and s.cast.subseteq(s.signed)
  invariant discardedAfterCheck = s.matched.union(s.mismatched).subseteq(s.challenged) and
    s.cast.intersect(s.matched.union(s.mismatched)) == Set()
  invariant exactCheck = s.matched.forall(i => s.sealed.get(i) == expected(i)) and
    s.mismatched.forall(i => s.sealed.get(i) != expected(i))
  invariant cancelledCannotComplete = s.cancelled.forall(i => s.completions.get(i) == 0)

  observation freshCastAfterCheck = s.matched.contains(1) and s.cast.contains(2)
  observation mismatchFound = s.mismatched.contains(1)
  observation freshCastAfterCancel = s.cancelled.contains(1) and s.cast.contains(2)

  run started = init.then(begin(1))
  run reviewed = started.then(sealedReply(1, true))
  run checking = reviewed.then(choose(1, true))
  run signing = reviewed.then(choose(1, false))
  run commitBeforeChoiceTest = started.then(choose(1, true)).then(choose(1, false))
    .expect(s.phase == "sealing" and s.challenged == Set() and s.signRequests == Set())
  run matchDiscardAndResealTest = checking.then(choose(1, false)).then(checkedReply(1))
    .then(checkedReply(1)).then(signedReply(1, 2)).then(castDraft(1)).then(begin(1))
    .expect(s.phase == "idle" and s.completions.get(1) == 1 and s.signRequests == Set())
    .then(begin(2)).then(sealedReply(2, true)).then(choose(2, false)).then(signedReply(2, 4))
    .then(castDraft(2)).expect(freshCastAfterCheck and s.cast == Set(2))
  run mismatchTest = started.then(sealedReply(1, false)).then(sealedReply(1, true))
    .then(choose(1, true)).then(checkedReply(1)).expect(mismatchFound and s.phase == "idle")
  run signExactCommitmentTest = signing.then(choose(1, true)).then(checkedReply(1))
    .then(signedReply(1, 3)).expect(s.phase == "signing" and s.completions.get(1) == 0)
    .then(signedReply(1, 2)).then(signedReply(1, 2)).then(castDraft(1))
    .expect(s.challenged == Set() and s.completions.get(1) == 1 and s.cast == Set(1))
  run cancelledSealTest = started.then(cancel).then(begin(2)).then(sealedReply(1, true))
    .expect(s.current == 2 and s.phase == "sealing" and s.sealed.get(1) == 0)
  run staleCheckTest = checking.then(cancel).then(begin(2)).then(sealedReply(2, false))
    .then(choose(2, true)).then(checkedReply(1)).expect(s.phase == "checking" and s.matched == Set())
    .then(checkedReply(2)).expect(s.mismatched == Set(2) and s.completions.get(1) == 0)
  run staleSignatureTest = signing.then(cancel).then(begin(2)).then(sealedReply(2, true))
    .then(choose(2, false)).then(signedReply(1, 2)).then(castDraft(1))
    .expect(s.phase == "signing" and s.signed == Set() and s.cast == Set())
    .then(signedReply(2, 4)).then(castDraft(2)).expect(freshCastAfterCancel)
}
