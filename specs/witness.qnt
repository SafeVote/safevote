// -*- mode: Bluespec; -*-

/// Witnesses: live prefix attestations, one terminal close each, and quorums.
///
/// Code modelled: `withWitness` and `requirePrefix` in remote/witness-state.ts (the
/// cursor file `KEY.prefix` and the immutable close file `KEY.close`), `witness` in
/// remote/operations.ts (the terminal close), `attest` and `certify` in
/// deploy/postgres/recovery.ts (live checkpoints), and `quorum` in
/// tests/reference/box/primitives.ts with `Board.step` in SafeVote/Box/Recount.lean (three of at
/// most four distinct valid signatures).
///
/// Abstraction. A board is named, and `PREFIXES` says which boards it extends. The
/// close digest commits to every row, so a close is identified with its board. A
/// live statement is identified with the board it attests: the writer generation
/// in the request is modelled in handoff.qnt. A faulty witness is one whose
/// signature exists on every board, which is the most a forger can do with its
/// key. Whoever runs the intake can show any board to any witness.
///
/// The constants are arbitrary. `witness` below fixes the deployed shape: four
/// witnesses and every set of three as a quorum.
module witnessProtocol {
  /// The witness keys of the election.
  const WITNESSES: Set[str]
  /// Witnesses that sign whatever they are asked to.
  const FAULTY: Set[str]
  /// The signer sets that certify, by name, and the members of each.
  const QUORUMS: Set[str]
  const MEMBERS: str -> Set[str]
  /// The boards that can be shown, and for each board the boards it extends,
  /// itself included.
  const BOARDS: Set[str]
  const PREFIXES: str -> Set[str]
  /// The board with no admissions.
  const GENESIS: str

  /// `KEY.prefix`: the board of the last live statement this witness signed.
  var cursor: str -> str
  /// `KEY.close`: the terminal close this witness decided, as (witness, board).
  var closeFile: Set[(str, str)]
  /// Live attestations that honest witnesses have released, as (witness, board).
  var attested: Set[(str, str)]
  /// Close signatures that honest witnesses have released, as (witness, board).
  var closeVotes: Set[(str, str)]
  /// The clocks of the witnesses have reached the end of voting.
  var ended: bool

  pure val HONEST = WITNESSES.exclude(FAULTY)

  /// `requirePrefix`: `longer` has every row of `shorter`, in order, at the front.
  pure def extends(longer: str, shorter: str): bool = PREFIXES.get(longer).contains(shorter)

  /// What the proofs need from the constants. Any two quorums share an honest
  /// witness. Three of four gives that when at most one witness is faulty.
  pure val quorumsIntersect = QUORUMS.forall(p => QUORUMS.forall(q =>
    HONEST.exists(w => MEMBERS.get(p).contains(w) and MEMBERS.get(q).contains(w))
  ))
  /// Extension is a partial order in which the prefixes of one board form a chain.
  pure val prefixesAreATree = and {
    BOARDS.contains(GENESIS),
    BOARDS.forall(a => extends(a, a) and extends(a, GENESIS)),
    BOARDS.forall(a => BOARDS.forall(b => extends(a, b) and extends(b, a) implies a == b)),
    BOARDS.forall(a => BOARDS.forall(b => BOARDS.forall(c =>
      extends(a, b) and extends(b, c) implies extends(a, c)
    ))),
    BOARDS.forall(a => BOARDS.forall(b => BOARDS.forall(c =>
      extends(a, b) and extends(a, c) implies extends(b, c) or extends(c, b)
    ))),
  }

  def signedLive(w: str, b: str): bool = FAULTY.contains(w) or attested.contains((w, b))
  def signedClose(w: str, b: str): bool = FAULTY.contains(w) or closeVotes.contains((w, b))
  /// `certify`: a quorum of attestations of one statement.
  def certifiedLive(b: str): bool =
    QUORUMS.exists(q => MEMBERS.get(q).forall(w => signedLive(w, b)))
  /// The close row the verifier accepts: a quorum of signatures of one close.
  def certifiedClose(b: str): bool =
    QUORUMS.exists(q => MEMBERS.get(q).forall(w => signedClose(w, b)))

  action init = all {
    cursor' = WITNESSES.mapBy(w => GENESIS),
    closeFile' = Set(),
    attested' = Set(),
    closeVotes' = Set(),
    ended' = false,
  }

  /// `attest`: an honest witness signs a live statement over board `b`. It refuses
  /// once it has a close file ("witness-closed") and it refuses a board that does
  /// not extend its cursor ("checkpoint-rollback", "checkpoint-fork"). The cursor
  /// is replaced after the signature is made and before it is returned.
  def mayAttest(w: str, b: str): bool = and {
    HONEST.contains(w),
    BOARDS.contains(b),
    closeFile.forall(saved => saved._1 != w),
    extends(b, cursor.get(w)),
  }
  action attest(w: str, b: str): bool = all {
    mayAttest(w, b),
    cursor' = cursor.set(w, b),
    attested' = attested.union(Set((w, b))),
    closeFile' = closeFile,
    closeVotes' = closeVotes,
    ended' = ended,
  }

  /// `witness`: an honest witness signs the close of board `b` after the end of
  /// voting ("wrong-witness-or-time"). The board must extend its cursor. The first
  /// close is written to a file that is never replaced, and any other close is
  /// refused from then on ("conflicting-close"). Signing the same close again is
  /// allowed.
  def mayClose(w: str, b: str): bool = and {
    HONEST.contains(w),
    BOARDS.contains(b),
    ended,
    extends(b, cursor.get(w)),
    closeFile.forall(saved => saved._1 != w or saved._2 == b),
  }
  action close(w: str, b: str): bool = all {
    mayClose(w, b),
    closeFile' = closeFile.union(Set((w, b))),
    closeVotes' = closeVotes.union(Set((w, b))),
    cursor' = cursor,
    attested' = attested,
    ended' = ended,
  }

  /// Voting ends.
  action deadline = all {
    not(ended),
    ended' = true,
    cursor' = cursor,
    closeFile' = closeFile,
    attested' = attested,
    closeVotes' = closeVotes,
  }

  /// Fault outside the stated assumptions: an honest witness loses its cursor and
  /// its close file, as after a restore of an empty directory. The signatures it
  /// has released stay in the world.
  action rollback(w: str): bool = all {
    HONEST.contains(w),
    cursor' = cursor.set(w, GENESIS),
    closeFile' = closeFile.filter(saved => saved._1 != w),
    attested' = attested,
    closeVotes' = closeVotes,
    ended' = ended,
  }

  action attestAny = {
    nondet w = WITNESSES.oneOf()
    nondet b = BOARDS.oneOf()
    attest(w, b)
  }
  action closeAny = {
    nondet w = WITNESSES.oneOf()
    nondet b = BOARDS.oneOf()
    close(w, b)
  }
  action rollbackAny = {
    nondet w = WITNESSES.oneOf()
    rollback(w)
  }

  /// The assumed environment: every honest witness keeps its two files.
  action step = any { attestAny, closeAny, deadline }
  /// The same with witnesses that can lose their files.
  action stepRollback = any { step, rollbackAny }

  // ---------------------------------------------------------------------------
  // Properties. Those declared `invariant` hold under `step` when the constants
  // satisfy `quorumsIntersect` and `prefixesAreATree`.

  /// Two different closes are never both certified.
  invariant oneCertifiedClose = BOARDS.forall(a => BOARDS.forall(b =>
    certifiedClose(a) and certifiedClose(b) implies a == b
  ))

  /// Certified live prefixes are ordered by extension.
  invariant certifiedPrefixesOrdered = BOARDS.forall(a => BOARDS.forall(b =>
    certifiedLive(a) and certifiedLive(b) implies extends(a, b) or extends(b, a)
  ))

  /// A frozen poll is never reopened: a certified close extends every certified
  /// live prefix, whichever was certified first.
  invariant closeExtendsCertifiedPrefixes = BOARDS.forall(a => BOARDS.forall(b =>
    certifiedLive(a) and certifiedClose(b) implies extends(b, a)
  ))

  /// An honest witness has at most one close.
  invariant oneCloseEach = closeFile.forall(x => closeFile.forall(y =>
    x._1 == y._1 implies x._2 == y._2
  ))

  /// Every close signature an honest witness released is its persisted close.
  invariant votesArePersisted = closeVotes.forall(x => closeFile.contains(x))

  /// Every witness has a cursor.
  invariant everyWitnessHasACursor = cursor.keys() == WITNESSES

  /// Only honest witnesses have files and released signatures in this model.
  invariant onlyHonestState = and {
    closeFile.forall(x => HONEST.contains(x._1) and BOARDS.contains(x._2)),
    attested.forall(x => HONEST.contains(x._1) and BOARDS.contains(x._2)),
    HONEST.forall(w => BOARDS.contains(cursor.get(w))),
  }

  /// The cursor of an honest witness extends everything it attested.
  invariant attestedBelowCursor = attested.forall(x => extends(cursor.get(x._1), x._2))

  /// The close of an honest witness extends its cursor.
  invariant closeExtendsCursor = closeFile.forall(x => extends(x._2, cursor.get(x._1)))

  /// Nothing closes before the end of voting.
  invariant noCloseBeforeTheEnd = not(ended) implies closeVotes == Set()

  /// All of the above together: this is inductive.
  val inductive = and {
    everyWitnessHasACursor,
    oneCloseEach,
    votesArePersisted,
    onlyHonestState,
    attestedBelowCursor,
    closeExtendsCursor,
    noCloseBeforeTheEnd,
  }

  /// Reached under `stepRollback`, and under `step` with two faulty witnesses.
  observation twoClosesCertified = BOARDS.exists(a => BOARDS.exists(b =>
    a != b and certifiedClose(a) and certifiedClose(b)
  ))

  /// Reached under `stepRollback`: two certified live prefixes of which neither
  /// extends the other.
  observation forkedPrefixesCertified = BOARDS.exists(a => BOARDS.exists(b =>
    certifiedLive(a) and certifiedLive(b) and not(extends(a, b)) and not(extends(b, a))
  ))

  /// Reached under `stepRollback`: a certified live prefix that the certified
  /// close does not contain.
  observation reopenedAfterClose = BOARDS.exists(a => BOARDS.exists(b =>
    certifiedLive(a) and certifiedClose(b) and not(extends(b, a))
  ))
}

/// Any number of witnesses, any quorums of which every two share an honest
/// witness, and any tree of boards. The proofs in proofs/witness.lean are about
/// this module, which restates the protocol's properties under its own names.
module witnessGeneral {
  const W: Set[str]
  const F: Set[str]
  const Q: Set[str]
  const M: str -> Set[str]
  const B: Set[str]
  const P: str -> Set[str]
  const G: str
  import witnessProtocol(
    WITNESSES = W,
    FAULTY = F,
    QUORUMS = Q,
    MEMBERS = M,
    BOARDS = B,
    PREFIXES = P,
    GENESIS = G
  ) as protocol

  assume quorumsShareAnHonestWitness = protocol::quorumsIntersect
  assume boardsFormATree = protocol::prefixesAreATree

  action init = protocol::init
  action step = protocol::step

  invariant oneCertifiedClose = protocol::oneCertifiedClose
  invariant certifiedPrefixesOrdered = protocol::certifiedPrefixesOrdered
  invariant closeExtendsCertifiedPrefixes = protocol::closeExtendsCertifiedPrefixes
  invariant everyWitnessHasACursor = protocol::everyWitnessHasACursor
  invariant oneCloseEach = protocol::oneCloseEach
  invariant votesArePersisted = protocol::votesArePersisted
  invariant onlyHonestState = protocol::onlyHonestState
  invariant attestedBelowCursor = protocol::attestedBelowCursor
  invariant closeExtendsCursor = protocol::closeExtendsCursor
  invariant noCloseBeforeTheEnd = protocol::noCloseBeforeTheEnd
}

/// The deployed shape: four witnesses, every three of them a quorum, and a
/// small tree of boards. "g" is the empty board. "a" and "b" are two different
/// first rows. "aa" and "ab" are two different second rows after "a".
module witnessShape {
  pure val FOUR = Set("w1", "w2", "w3", "w4")
  pure val THREES = Set("q123", "q124", "q134", "q234")
  pure val MEMBERS_OF_THREES = Map(
    "q123" -> Set("w1", "w2", "w3"),
    "q124" -> Set("w1", "w2", "w4"),
    "q134" -> Set("w1", "w3", "w4"),
    "q234" -> Set("w2", "w3", "w4")
  )
  pure val TREE = Set("g", "a", "b", "aa", "ab")
  pure val TREE_PREFIXES = Map(
    "g" -> Set("g"),
    "a" -> Set("g", "a"),
    "b" -> Set("g", "b"),
    "aa" -> Set("g", "a", "aa"),
    "ab" -> Set("g", "a", "ab")
  )
}

/// One faulty witness. By the symmetry of the four names this covers each choice.
module witness {
  import witnessShape.*
  import witnessProtocol(
    WITNESSES = FOUR,
    FAULTY = Set("w1"),
    QUORUMS = THREES,
    MEMBERS = MEMBERS_OF_THREES,
    BOARDS = TREE,
    PREFIXES = TREE_PREFIXES,
    GENESIS = "g"
  ).*

  /// The constants meet what the proofs assume, and the named quorums are
  /// exactly the rule of the code: at least three distinct signers.
  invariant shapeIsThreeOfFour = and {
    quorumsIntersect,
    prefixesAreATree,
    TREE.forall(b => certifiedClose(b) == (FOUR.filter(w => signedClose(w, b)).size() >= 3)),
    TREE.forall(b => certifiedLive(b) == (FOUR.filter(w => signedLive(w, b)).size() >= 3)),
  }

  /// Live prefixes grow, the poll ends, and three witnesses certify one close.
  run closeTest = init
    .then(attest("w2", "a")).then(attest("w3", "a")).expect(certifiedLive("a"))
    .then(attest("w2", "aa")).then(attest("w4", "aa")).expect(certifiedLive("aa"))
    .expect(not(mayClose("w2", "aa")))
    .then(deadline)
    .then(close("w2", "aa")).then(close("w4", "aa")).expect(certifiedClose("aa"))
    .then(close("w3", "aa")).then(close("w3", "aa"))
    .expect(TREE.forall(b => certifiedClose(b) == (b == "aa")))

  /// An honest witness refuses a second close, a shorter board, a fork of its
  /// cursor, and any live statement after its close.
  run refusalsTest = init
    .then(attest("w2", "a"))
    .expect(not(mayAttest("w2", "g")) and not(mayAttest("w2", "b")) and mayAttest("w2", "ab"))
    .then(deadline)
    .expect(not(mayClose("w2", "b")) and not(mayClose("w2", "g")))
    .then(close("w2", "aa"))
    .expect(mayClose("w2", "aa") and not(mayClose("w2", "ab")) and not(mayClose("w2", "a")))
    .expect(not(mayAttest("w2", "aa")))
    .expect(not(mayClose("w1", "aa")) and not(mayAttest("w1", "a")))

  /// The faulty witness signs two closes. Each gets at most two honest
  /// signatures between them, so only one is certified.
  run oneFaultyTest = init.then(deadline)
    .then(close("w2", "a")).then(close("w3", "a")).expect(certifiedClose("a"))
    .then(close("w4", "b")).expect(not(certifiedClose("b")))
    .expect(not(mayClose("w2", "b")) and not(mayClose("w3", "b")))

  /// Expected violation. Outside the assumptions, one honest witness loses its
  /// files. With the faulty witness, {w1, w2, w3} certify the close of "a". Then
  /// w3 starts from nothing and {w1, w3, w4} certify the close of "b".
  run rollbackCertifiesTwoClosesTest = init.then(deadline)
    .then(close("w2", "a")).then(close("w3", "a")).expect(certifiedClose("a"))
    .then(rollback("w3"))
    .then(close("w3", "b")).then(close("w4", "b")).expect(certifiedClose("b"))
    .expect(twoClosesCertified and not(oneCertifiedClose))
    .expect(not(votesArePersisted))

  /// Expected violation. The same loss during voting certifies two prefixes that
  /// fork, and then a close that does not contain a certified prefix.
  run rollbackForksPrefixesTest = init
    .then(attest("w2", "aa")).then(attest("w3", "aa")).expect(certifiedLive("aa"))
    .then(rollback("w3"))
    .then(attest("w3", "ab")).then(attest("w4", "ab")).expect(certifiedLive("ab"))
    .expect(forkedPrefixesCertified and not(certifiedPrefixesOrdered))
    .then(deadline)
    .then(close("w3", "ab")).then(close("w4", "ab")).expect(certifiedClose("ab"))
    .expect(reopenedAfterClose and not(closeExtendsCertifiedPrefixes))
}

/// No faulty witness.
module witnessHonest {
  import witnessShape.*
  import witnessProtocol(
    WITNESSES = FOUR,
    FAULTY = Set(),
    QUORUMS = THREES,
    MEMBERS = MEMBERS_OF_THREES,
    BOARDS = TREE,
    PREFIXES = TREE_PREFIXES,
    GENESIS = "g"
  ).*
}

/// Two faulty witnesses, which is more than three of four tolerates. Two quorums
/// then share no honest witness and two closes are certified without any fault
/// in the honest ones.
module witnessTwoFaulty {
  import witnessShape.*
  import witnessProtocol(
    WITNESSES = FOUR,
    FAULTY = Set("w1", "w2"),
    QUORUMS = THREES,
    MEMBERS = MEMBERS_OF_THREES,
    BOARDS = TREE,
    PREFIXES = TREE_PREFIXES,
    GENESIS = "g"
  ).*

  /// Expected violation.
  run twoFaultyCertifyTwoClosesTest = init.then(deadline)
    .expect(not(quorumsIntersect))
    .then(close("w3", "a")).then(close("w4", "b"))
    .expect(twoClosesCertified and not(oneCertifiedClose))
}
