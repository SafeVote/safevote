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
    matched: Set[int], mismatched: Set[int], retired: Set[int], disclosed: Set[int],
    cancelled: Set[int], completions: int -> int,
  }
  var s: State
  action init = s' = {
    phase: "idle", current: 0, sealed: Map(1 -> 0, 2 -> 0),
    challenged: Set(), signRequests: Set(), signed: Set(), cast: Set(),
    matched: Set(), mismatched: Set(), retired: Set(), disclosed: Set(), cancelled: Set(), completions: Map(1 -> 0, 2 -> 0),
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
    else if (challenge) { ...s, phase: "retiring", challenged: s.challenged.union(Set(seed)) }
    else { ...s, phase: "signing", signRequests: s.signRequests.union(Set(seed)) }

  // The original, signable review must acknowledge cancellation. Only then may
  // a second worker recompute the draft from the committed seed and marks.
  action retireReply(seed: int, ok: bool): bool = s' =
    if (s.phase != "retiring" or seed != s.current) s
    else if (ok) { ...s, phase: "checking", retired: s.retired.union(Set(seed)) }
    else { ...s, phase: "idle", cancelled: s.cancelled.union(Set(seed)) }
  action checkedReply(seed: int, external: bool): bool = s' =
    if (s.phase != "checking" or seed != s.current) s else {
      ...s, phase: if (external) "readyToDisclose" else "idle",
      completions: if (external) s.completions else s.completions.set(seed, s.completions.get(seed) + 1),
      matched: if (s.sealed.get(seed) == expected(seed)) s.matched.union(Set(seed)) else s.matched,
      mismatched: if (s.sealed.get(seed) != expected(seed)) s.mismatched.union(Set(seed)) else s.mismatched,
    }
  // The recipient can see the packet as soon as the disclosure callback starts,
  // including when its promise later rejects or the voter aborts the transfer.
  action disclose(seed: int): bool = s' =
    if (s.phase == "readyToDisclose" and seed == s.current)
      { ...s, phase: "disclosing", disclosed: s.disclosed.union(Set(seed)) } else s
  action disclosureReply(seed: int, ok: bool): bool = s' =
    if (s.phase != "disclosing" or seed != s.current) s
    else if (ok) { ...s, phase: "idle", completions: s.completions.set(seed, s.completions.get(seed) + 1) }
    else { ...s, phase: "idle", cancelled: s.cancelled.union(Set(seed)) }
  action signedReply(seed: int, bytes: int): bool = s' =
    if (s.phase == "signing" and seed == s.current and bytes == s.sealed.get(seed))
      { ...s, phase: "signed", completions: s.completions.set(seed, s.completions.get(seed) + 1),
        signed: s.signed.union(Set(seed)) }
    else s
  action castDraft(seed: int): bool = s' =
    if (s.phase == "signed" and seed == s.current)
      { ...s, phase: "cast", cast: s.cast.union(Set(seed)) } else s
  action cancel = s' =
    if (Set("sealing", "review", "retiring", "checking", "readyToDisclose", "disclosing", "signing").contains(s.phase))
      { ...s, phase: "idle", cancelled: s.cancelled.union(Set(s.current)) }
    else s

  action step = {
    nondet seed = seeds.oneOf()
    nondet honest = Bool.oneOf()
    any { begin(seed), sealedReply(seed, honest), choose(seed, honest), retireReply(seed, honest),
      checkedReply(seed, honest), disclose(seed), disclosureReply(seed, honest),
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

  invariant releaseAfterRetirement = s.retired.subseteq(s.challenged) and
    s.disclosed.subseteq(s.retired.intersect(s.matched.union(s.mismatched)))
  invariant disclosureIsTerminal = s.disclosed.forall(i => not(s.signRequests.contains(i)) and
    (s.cancelled.contains(i) or s.completions.get(i) == 1 or (s.current == i and s.phase == "disclosing")))

  observation freshCastAfterDisclosure = s.disclosed.contains(1) and s.completions.get(1) == 1 and s.cast.contains(2)
  observation interruptedDisclosure = s.disclosed.contains(1) and s.cancelled.contains(1)
  observation freshCastAfterCheck = s.matched.contains(1) and s.cast.contains(2)
  observation mismatchFound = s.mismatched.contains(1)
  observation freshCastAfterCancel = s.cancelled.contains(1) and s.cast.contains(2)

  run started = init.then(begin(1))
  run reviewed = started.then(sealedReply(1, true))
  run retiring = reviewed.then(choose(1, true))
  run checking = retiring.then(retireReply(1, true))
  run exportReady = checking.then(checkedReply(1, true))
  run released = exportReady.then(disclose(1))
  run signing = reviewed.then(choose(1, false))
  run commitBeforeChoiceTest = started.then(choose(1, true)).then(choose(1, false))
    .expect(s.phase == "sealing" and s.challenged == Set() and s.signRequests == Set())
  run matchDiscardAndResealTest = checking.then(choose(1, false)).then(checkedReply(1, false))
    .then(checkedReply(1, false)).then(signedReply(1, 2)).then(castDraft(1)).then(begin(1))
    .expect(s.phase == "idle" and s.completions.get(1) == 1 and s.signRequests == Set())
    .then(begin(2)).then(sealedReply(2, true)).then(choose(2, false)).then(signedReply(2, 4))
    .then(castDraft(2)).expect(freshCastAfterCheck and s.cast == Set(2))
  run mismatchTest = started.then(sealedReply(1, false)).then(sealedReply(1, true))
    .then(choose(1, true)).then(retireReply(1, true)).then(checkedReply(1, false)).expect(mismatchFound and s.phase == "idle")
  run signExactCommitmentTest = signing.then(choose(1, true)).then(checkedReply(1, false))
    .then(signedReply(1, 3)).expect(s.phase == "signing" and s.completions.get(1) == 0)
    .then(signedReply(1, 2)).then(signedReply(1, 2)).then(castDraft(1))
    .expect(s.challenged == Set() and s.completions.get(1) == 1 and s.cast == Set(1))
  run cancelledSealTest = started.then(cancel).then(begin(2)).then(sealedReply(1, true))
    .expect(s.current == 2 and s.phase == "sealing" and s.sealed.get(1) == 0)
  run staleCheckTest = checking.then(cancel).then(begin(2)).then(sealedReply(2, false))
    .then(choose(2, true)).then(retireReply(2, true)).then(checkedReply(1, false)).expect(s.phase == "checking" and s.matched == Set())
    .then(checkedReply(2, false)).expect(s.mismatched == Set(2) and s.completions.get(1) == 0)
  run retirementFailureTest = retiring.then(checkedReply(1, true)).then(disclose(1))
    .expect(s.phase == "retiring" and s.disclosed == Set())
    .then(retireReply(1, false)).then(retireReply(1, true)).then(disclose(1)).then(choose(1, false))
    .expect(s.cancelled == Set(1) and s.retired == Set() and s.disclosed == Set() and s.signRequests == Set())
  run cancelBeforeDisclosureTest = exportReady.then(cancel).then(disclose(1)).then(choose(1, false))
    .expect(s.retired == Set(1) and s.disclosed == Set() and s.signRequests == Set())
  run signedNeverDisclosesTest = signing.then(retireReply(1, true)).then(checkedReply(1, true))
    .then(disclose(1)).then(signedReply(1, 2)).then(disclose(1)).then(castDraft(1)).then(disclose(1))
    .expect(s.cast == Set(1) and s.disclosed == Set())
  run successfulDisclosureTest = released.then(disclosureReply(1, true)).then(disclosureReply(1, true))
    .then(begin(2)).then(sealedReply(2, true)).then(choose(2, false)).then(signedReply(2, 4))
    .then(castDraft(2)).expect(freshCastAfterDisclosure and s.signRequests == Set(2))
  run failedDisclosureTest = released.then(disclosureReply(1, false)).then(choose(1, false))
    .then(signedReply(1, 2)).then(castDraft(1))
    .expect(interruptedDisclosure and s.completions.get(1) == 0 and s.signRequests == Set() and s.cast == Set())
  run abortedDisclosureTest = released.then(cancel).then(begin(2)).then(sealedReply(2, true))
    .then(choose(2, true)).then(retireReply(2, true)).then(checkedReply(2, true)).then(disclose(2))
    .then(disclosureReply(1, true)).then(choose(1, false)).expect(s.phase == "disclosing" and s.signRequests == Set())
    .then(disclosureReply(2, true)).expect(interruptedDisclosure and s.completions == Map(1 -> 0, 2 -> 1))
  run disclosedMismatchTest = started.then(sealedReply(1, false)).then(choose(1, true))
    .then(retireReply(1, true)).then(checkedReply(1, true)).then(disclose(1)).then(disclosureReply(1, true))
    .expect(mismatchFound and s.disclosed == Set(1) and s.completions.get(1) == 1 and s.signRequests == Set())
  run staleSignatureTest = signing.then(cancel).then(begin(2)).then(sealedReply(2, true))
    .then(choose(2, false)).then(signedReply(1, 2)).then(castDraft(1))
    .expect(s.phase == "signing" and s.signed == Set() and s.cast == Set())
    .then(signedReply(2, 4)).then(castDraft(2)).expect(freshCastAfterCancel)
}
