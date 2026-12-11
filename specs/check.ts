/* Runs every check of the Quint models and compares each outcome with the one written in the
   tables below. `node specs/check.ts` needs Node only: it typechecks the models, runs their
   scenario tests and simulates each step relation against the invariants that hold under it.
   `node specs/check.ts verify` needs the Veil backend, which `npx quint veil install` sets up: it
   visits every reachable state of the small instances, searches for each expected violation and
   checks the witness proof. Seeds, samples and steps are fixed, so a run is repeatable. */
import { spawnSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { performance } from "node:perf_hooks";
import { fileURLToPath } from "node:url";

const specs = fileURLToPath(new URL(".", import.meta.url));
const quint = join(specs, "node_modules", "@informalsystems", "quint", "dist", "src", "cli.js");
// Veil runs Lean through elan, which installs into the home directory.
const path = join(homedir(), ".elan", "bin") + delimiter + (process.env["PATH"] ?? "");

/** A step relation of one model, what is true of it, and the instances it is checked on. */
type Relation = {
  file: string;
  init?: string;
  step: string;
  /** Invariants that hold in every reachable state. */
  holds: readonly string[];
  /** Observations that some reachable state satisfies: the expected violations. Each is searched
      for in the first instance listed under `enumerate`. */
  reaches?: readonly string[];
  /** The instance to simulate, with the number of samples and the steps in each. */
  simulate?: readonly [main: string, samples: number, steps: number];
  /** The instances whose reachable states are all visited. */
  enumerate: readonly string[];
};
const without = (all: readonly string[], ...gone: string[]): string[] =>
  all.filter((name) => !gone.includes(name));

const intake = [
  "slotsContiguous",
  "revisionsInOrder",
  "onlyTheRoll",
  "verifierAccepts",
  "retryReturnsTheReceipt",
  "usedRevisionRefused",
  "insideTheWindow",
  "frozenBoardFixed",
  "receiptOnlyForAdmittedSlot",
  "everyRowHasItsReceipt",
  "receiptsVerify",
  "statusIsAdmitted",
  "nothingAfterTheDeadline",
];
const hosted = [
  "slotsContiguous",
  "revisionsInOrder",
  "insideTheWindow",
  "verifierAccepts",
  "reservesWhatLocalAdmits",
  "adaptersAgree",
  "nothingAfterTheDeadline",
  "evidenceIsArchived",
  "archiveHoldsReservedRows",
  "releasedIsRetained",
  "pendingIsNotAccepted",
  "oneReceiptPerSlot",
  "receiptsVerify",
  "frozenBoardIsComplete",
  "recoveryReproducesTheBoard",
  "recoveryNeverInvents",
  "exportKeepsReleased",
];
/** What still holds of the hosted intake when the primary or the archive loses state. A restored
    primary loses the latch with its rows: `nothingAfterTheDeadline` holds here because the clock
    of these relations does not go back. */
const reserving = [
  "slotsContiguous",
  "revisionsInOrder",
  "insideTheWindow",
  "verifierAccepts",
  "reservesWhatLocalAdmits",
  "adaptersAgree",
  "nothingAfterTheDeadline",
  "oneReceiptPerSlot",
  "pendingIsNotAccepted",
  "recoveryNeverInvents",
];
const witness = [
  "oneCertifiedClose",
  "certifiedPrefixesOrdered",
  "closeExtendsCertifiedPrefixes",
  "oneCloseEach",
  "votesArePersisted",
  "everyWitnessHasACursor",
  "onlyHonestState",
  "attestedBelowCursor",
  "closeExtendsCursor",
  "noCloseBeforeTheEnd",
];
const handoff = [
  "oneReleasingWriter",
  "fencedWriterIsIdle",
  "staleDatabasesAreRetired",
  "successorStartsFromCertificate",
  "releasedIsRecorded",
  "recordsAreArchived",
  "servingKeepsReleased",
  "reservedIsKept",
  "certificateCoversReservations",
  "witnessedIsKept",
  "certificateKeepsReleased",
  "certificateKeepsWitnessed",
  "generationsAreCounted",
  "retainedOnce",
  "sourceNeverStranded",
];

/** What a fault leaves standing in handoff.qnt, written as what it breaks. */
const standing = (...gone: string[]): string[] => without(handoff, ...gone);
/** What fails once the authority is restored along with the ballot database. */
const restored = [
  "reservedIsKept",
  "certificateCoversReservations",
  "successorStartsFromCertificate",
  "witnessedIsKept",
  "releasedIsRecorded",
  "servingKeepsReleased",
];

const recording = [
  "pendingIsCurrent",
  "durableReservation",
  "reservedBeforeWitness",
  "noRivalSigned",
  "verifiedBeforeRelease",
  "stableRetry",
  "witnessedPrefix",
];
const windowSafety = [
  "insideWindow",
  "noBackdating",
  "cutoffDurable",
  "noNewSlotAfterEnd",
  "committedReservation",
  "receiptBacked",
  "freezeFixed",
];
const clockSafety = [
  "boundedClocks",
  "retainedCoversPrimary",
  "durableFloor",
  "matchedRecovery",
  "exactCommit",
  "noLateAdmission",
];
const exchangeSafety = [
  "scheduledOnly",
  "pendingIsCurrent",
  "abandonedCannotLock",
  "allFinalsRequired",
  "checkedBeforeSigning",
  "lockAfterChecks",
];
const frozenHandoffSafety = [
  "oneWriter",
  "fenceBeforeMove",
  "currentSigner",
  "exactPrefix",
  "activationLast",
];
const prefixAckSafety = [
  "observedWinners",
  "boundedWinners",
  "exactOnUse",
  "ackHashes",
  "ackPhase",
];
const signerSafety = [
  "currentOnUse",
  "authorizedDispatch",
  "fenceWaits",
  "firstResultWins",
  "atMostOneKeyCall",
];
const tallySafety = [
  "eachCall",
  "currentReply",
  "prefixPreserved",
  "wholeBatch",
  "exactCheckpoint",
  "checkedWrite",
  "finalNote",
];
const canvassSafety = [
  "exactRequest",
  "beforeWinner",
  "validChain",
  "currentRows",
  "revalidated",
  "completeClose",
];
const bindingSafety = [
  "immutableChoice",
  "intentBeforeCommit",
  "freshAcknowledgment",
  "rollbackStops",
  "exactLedger",
  "currentWriter",
];
const closeSafety = [
  "currentWriter",
  "exactIntent",
  "noReissue",
  "verifiedWinner",
  "matchingWrite",
  "orderedStages",
  "linkedCanvass",
];
const guardedSafety = [
  "drainedIntent",
  "windowBeforeIntent",
  "primaryAfterIntent",
  "markerBound",
  "ackAfterRetention",
  "currentWriter",
  "guardedClose",
  "rollbackStops",
];
const reservationSafety = [
  "intentPreserved",
  "currentWriter",
  "authorityRequired",
  "matchingBeforeSign",
  "noRivalRequest",
  "acknowledgedReply",
];
const relations: Relation[] = [
  {
    file: "frozen-count-handoff",
    step: "step",
    holds: frozenHandoffSafety,
    simulate: ["frozenCountHandoff", 1000, 40],
    enumerate: ["frozenCountHandoff"],
  },
  {
    file: "frozen-count-handoff",
    step: "stepEarly",
    holds: without(frozenHandoffSafety, "activationLast"),
    reaches: ["earlyActivation"],
    enumerate: ["frozenCountHandoff"],
  },
  {
    file: "frozen-count-handoff",
    step: "stepHeadOnly",
    holds: without(frozenHandoffSafety, "exactPrefix"),
    reaches: ["forkTransferred"],
    enumerate: ["frozenCountHandoff"],
  },
  {
    file: "count-prefix-ack",
    step: "step",
    holds: prefixAckSafety,
    simulate: ["countPrefixAck", 1000, 40],
    enumerate: ["countPrefixAck"],
  },
  {
    file: "count-prefix-ack",
    step: "stepScalar",
    holds: without(prefixAckSafety, "exactOnUse"),
    reaches: ["staleSlotReturned"],
    enumerate: ["countPrefixAck"],
  },
  {
    file: "count-prefix-ack",
    step: "stepLast",
    holds: without(prefixAckSafety, "ackHashes"),
    reaches: ["forkAcknowledged"],
    enumerate: ["countPrefixAck"],
  },
  {
    file: "count-prefix-ack",
    step: "stepNoPhase",
    holds: without(prefixAckSafety, "ackPhase"),
    reaches: ["lostCompaction"],
    enumerate: ["countPrefixAck"],
  },
  {
    file: "count-prefix-ack",
    step: "stepEarlyAck",
    holds: without(prefixAckSafety, "ackHashes", "ackPhase"),
    reaches: ["prematureAppend", "prematureCompaction"],
    enumerate: ["countPrefixAck"],
  },
  {
    file: "count-signer-fence",
    step: "step",
    holds: signerSafety,
    simulate: ["countSignerFence", 1000, 40],
    enumerate: ["countSignerFence"],
  },
  {
    file: "count-signer-fence",
    step: "stepCachedPermit",
    holds: without(signerSafety, "authorizedDispatch"),
    reaches: ["cachedPermitUsed"],
    enumerate: ["countSignerFence"],
  },
  {
    file: "count-signer-fence",
    step: "stepTrustLocal",
    holds: without(signerSafety, "currentOnUse"),
    reaches: ["staleReopen"],
    enumerate: ["countSignerFence"],
  },
  {
    file: "count-signer-fence",
    step: "stepEarlyFence",
    holds: without(signerSafety, "fenceWaits"),
    reaches: ["fenceBeforeResolution"],
    enumerate: ["countSignerFence"],
  },
  {
    file: "count-signer-fence",
    step: "stepResign",
    holds: without(signerSafety, "atMostOneKeyCall"),
    reaches: ["repeatedKeyCall"],
    enumerate: ["countSignerFence"],
  },
  {
    file: "guarded-tally",
    step: "step",
    holds: tallySafety,
    simulate: ["guardedTally", 1000, 40],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-tally",
    step: "stepOnce",
    holds: without(tallySafety, "eachCall"),
    reaches: ["fencedCall", "redundantCall"],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-tally",
    step: "stepOverwrite",
    holds: without(tallySafety, "prefixPreserved"),
    reaches: ["overwritten"],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-tally",
    step: "stepPartial",
    holds: without(tallySafety, "wholeBatch"),
    reaches: ["partialWinner"],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-tally",
    step: "stepStale",
    holds: without(tallySafety, "exactCheckpoint"),
    reaches: ["losingCheckpoint"],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-tally",
    step: "stepEarly",
    holds: without(tallySafety, "finalNote"),
    reaches: ["earlyTally"],
    enumerate: ["guardedTally"],
  },
  {
    file: "guarded-canvass",
    step: "step",
    holds: canvassSafety,
    simulate: ["guardedCanvass", 1000, 30],
    enumerate: ["guardedCanvass"],
  },
  {
    file: "guarded-canvass",
    step: "stepRival",
    holds: without(canvassSafety, "exactRequest"),
    reaches: ["wrongVotingRow", "wrongCanvassRow"],
    enumerate: ["guardedCanvass"],
  },
  {
    file: "guarded-canvass",
    step: "stepCached",
    holds: without(canvassSafety, "revalidated"),
    reaches: ["lostRace", "uncheckedRetry"],
    enumerate: ["guardedCanvass"],
  },
  {
    file: "guarded-canvass",
    step: "stepSkip",
    holds: without(canvassSafety, "currentRows"),
    reaches: ["absentCanvass"],
    enumerate: ["guardedCanvass"],
  },
  {
    file: "guarded-canvass",
    step: "stepEarly",
    holds: without(canvassSafety, "completeClose"),
    reaches: ["prematureClose"],
    enumerate: ["guardedCanvass"],
  },
  {
    file: "close-binding",
    step: "step",
    holds: bindingSafety,
    simulate: ["closeBinding", 1000, 30],
    enumerate: ["closeBinding"],
  },
  {
    file: "close-binding",
    step: "stepRebind",
    holds: without(bindingSafety, "rollbackStops"),
    reaches: ["rebound"],
    enumerate: ["closeBinding"],
  },
  {
    file: "close-binding",
    step: "stepCached",
    holds: without(bindingSafety, "freshAcknowledgment"),
    reaches: ["staleAcknowledgment"],
    enumerate: ["closeBinding"],
  },
  {
    file: "close-binding",
    step: "stepSubstitute",
    holds: without(bindingSafety, "exactLedger"),
    reaches: ["wrongLedger"],
    enumerate: ["closeBinding"],
  },
  {
    file: "close-binding",
    step: "stepUnfenced",
    holds: without(bindingSafety, "currentWriter"),
    reaches: ["fencedUse"],
    enumerate: ["closeBinding"],
  },
  {
    file: "guarded-close",
    step: "step",
    holds: closeSafety,
    simulate: ["guardedClose", 1000, 30],
    enumerate: ["guardedClose"],
  },
  {
    file: "guarded-close",
    step: "stepNoIntent",
    holds: without(closeSafety, "exactIntent"),
    reaches: ["missingIntent", "rivalRelease"],
    enumerate: ["guardedClose"],
  },
  {
    file: "guarded-close",
    step: "stepTrustReply",
    holds: without(closeSafety, "verifiedWinner"),
    reaches: ["badWinner"],
    enumerate: ["guardedClose"],
  },
  {
    file: "guarded-close",
    step: "stepHeadOnly",
    holds: without(closeSafety, "linkedCanvass"),
    reaches: ["lostWinner", "substitutedWinner"],
    enumerate: ["guardedClose"],
  },
  {
    file: "guarded-freeze",
    step: "step",
    holds: guardedSafety,
    simulate: ["guardedFreeze", 1000, 30],
    enumerate: ["guardedFreeze"],
  },
  {
    file: "guarded-freeze",
    step: "stepIgnoreIntent",
    holds: without(guardedSafety, "drainedIntent"),
    reaches: ["rivalReservation"],
    enumerate: ["guardedFreeze"],
  },
  {
    file: "guarded-freeze",
    step: "stepIgnoreGap",
    holds: without(guardedSafety, "windowBeforeIntent"),
    reaches: ["brokenClock"],
    enumerate: ["guardedFreeze"],
  },
  {
    file: "guarded-freeze",
    step: "stepEarly",
    holds: without(guardedSafety, "guardedClose"),
    reaches: ["prematureClose"],
    enumerate: ["guardedFreeze"],
  },
  {
    file: "guarded-freeze",
    step: "stepUnfenced",
    holds: without(guardedSafety, "currentWriter"),
    reaches: ["retiredClose"],
    enumerate: ["guardedFreeze"],
  },
  {
    file: "reservation-journal",
    step: "step",
    holds: reservationSafety,
    simulate: ["reservationJournal", 1000, 30],
    enumerate: ["reservationJournal"],
  },
  {
    file: "reservation-journal",
    step: "stepHeadOnly",
    holds: without(reservationSafety, "intentPreserved", "noRivalRequest"),
    reaches: ["rivalAfterRestore"],
    enumerate: ["reservationJournal"],
  },
  {
    file: "reservation-journal",
    step: "stepUnfenced",
    holds: without(reservationSafety, "currentWriter"),
    reaches: ["retiredCommit"],
    enumerate: ["reservationJournal"],
  },
  {
    file: "reservation-journal",
    step: "stepOffline",
    holds: without(reservationSafety, "authorityRequired"),
    reaches: ["offlineSignature"],
    enumerate: ["reservationJournal"],
  },
  {
    file: "guardian-exchange",
    step: "step",
    holds: exchangeSafety,
    simulate: ["guardianExchange", 1000, 30],
    enumerate: ["guardianExchange"],
  },
  {
    file: "guardian-exchange",
    step: "stepDuplicates",
    holds: without(exchangeSafety, "checkedBeforeSigning", "lockAfterChecks"),
    reaches: ["duplicateSubstitution"],
    enumerate: ["guardianExchange"],
  },
  {
    file: "guardian-exchange",
    step: "stepEarly",
    holds: without(exchangeSafety, "checkedBeforeSigning", "lockAfterChecks"),
    reaches: ["signedWithoutOpening"],
    enumerate: ["guardianExchange"],
  },
  {
    file: "clock-retention",
    step: "step",
    holds: clockSafety,
    simulate: ["clockRetention", 1000, 30],
    enumerate: ["clockRetention"],
  },
  {
    file: "clock-retention",
    step: "stepPrimaryFirst",
    holds: without(clockSafety, "retainedCoversPrimary", "durableFloor", "noLateAdmission"),
    reaches: ["lostCutoff"],
    enumerate: ["clockRetention"],
  },
  {
    file: "clock-retention",
    step: "stepHeadOnly",
    holds: without(clockSafety, "matchedRecovery", "exactCommit", "noLateAdmission"),
    reaches: ["ignoredCutoff"],
    enumerate: ["clockRetention"],
  },
  {
    // Proposed signed voting window. The counterexamples each weaken one lock decision.
    file: "admission-window",
    step: "step",
    holds: windowSafety,
    simulate: ["admissionWindow", 1000, 30],
    enumerate: ["admissionWindow"],
  },
  {
    file: "admission-window",
    step: "stepDispatchOnly",
    holds: without(windowSafety, "insideWindow", "noBackdating", "noNewSlotAfterEnd"),
    reaches: ["lateReservation"],
    enumerate: ["admissionWindow"],
  },
  {
    file: "admission-window",
    step: "stepLostLatch",
    holds: without(windowSafety, "cutoffDurable", "noNewSlotAfterEnd"),
    reaches: ["reopenedAfterRollback"],
    enumerate: ["admissionWindow"],
  },
  {
    // Proposed cross-primary recovery, separate from the same-database transfer.
    file: "primary-loss",
    step: "step",
    holds: [
      "fencedFirst",
      "markerRespected",
      "currentHead",
      "freezePreserved",
      "knownReservation",
      "noRivalRequest",
    ],
    simulate: ["primaryLoss", 1000, 20],
    enumerate: ["primaryLoss"],
  },
  {
    file: "primary-loss",
    step: "stepPrefixOnly",
    holds: ["fencedFirst", "markerRespected"],
    reaches: ["rivalAfterLoss", "staleAfterLoss", "reopenedAfterLoss"],
    enumerate: ["primaryLoss"],
  },
  {
    file: "writer-transfer",
    step: "step",
    holds: [
      "currentWriterOnly",
      "exactTransfer",
      "earlierWritesFixed",
      "pendingSurvives",
      "exactRetry",
      "releasedRetained",
    ],
    simulate: ["writerTransfer", 1000, 40],
    enumerate: ["writerTransfer"],
  },
  {
    file: "retention",
    step: "step",
    holds: [
      "retainedMonotone",
      "freezeRetained",
      "acknowledgedPrefix",
      "exactReply",
      "checkedBeforeRelease",
      "currentBeforeWrite",
    ],
    simulate: ["retention", 1000, 40],
    enumerate: ["retention"],
  },
  {
    // Local traces exercise the stores. The independent authority remains a design.
    file: "assignment-recovery",
    step: "step",
    holds: [
      "rolesSeparated",
      "withdrawBeforeTakeover",
      "currentServiceOnly",
      "noStaleGrants",
      "onlyAssignedAccount",
      "permanentRetirement",
      "serializedCheckpoints",
    ],
    simulate: ["assignmentRecovery", 1000, 40],
    enumerate: ["assignmentRecovery"],
  },
  {
    // Proposed promotion process. External roles and custody are assumptions.
    file: "release",
    step: "step",
    holds: [
      "approvalCurrent",
      "independentlyDeployed",
      "frozenBaseline",
      "emergencyOnly",
      "retainedContinuity",
      "reconciledBeforeResume",
    ],
    simulate: ["release", 1000, 40],
    enumerate: ["release"],
  },
  {
    file: "management",
    step: "step",
    holds: [
      "independentRevocation",
      "noRevokedStarts",
      "noStaleStarts",
      "noCrossRole",
      "drainedBeforeReopen",
    ],
    simulate: ["management", 1000, 40],
    enumerate: ["management"],
  },
  {
    file: "freeze",
    init: "initFreeze",
    step: "stepFreeze",
    holds: [
      ...recording,
      "frozenForever",
      "verifiedHeadOnly",
      "frozenEvidenceFixed",
      "exactWhenFrozen",
    ],
    simulate: ["freeze", 1000, 40],
    enumerate: ["freeze"],
  },
  {
    file: "reissue",
    step: "stepReissue",
    holds: [
      ...recording,
      "allowedHistory",
      "allowedReservations",
      "exactAfterChange",
      "retiredCannotPropose",
    ],
    simulate: ["reissue", 1000, 50],
    enumerate: ["reissue"],
  },
  {
    file: "recording",
    step: "step",
    holds: recording,
    simulate: ["recording", 1000, 40],
    enumerate: ["recording"],
  },
  {
    file: "intake",
    step: "step",
    holds: intake,
    simulate: ["intake", 5000, 30],
    enumerate: ["intakeSmall"],
  },
  {
    // The clock may step back. The deadline is a latch, so nothing is admitted after it was read.
    file: "intake",
    step: "stepSkew",
    holds: intake,
    simulate: ["intake", 3000, 30],
    enumerate: ["intakeSmall"],
  },
  {
    // The database file is restored to an earlier state: too many states to visit them all.
    file: "intake",
    step: "stepRollback",
    holds: [],
    reaches: ["receiptOutsideRecord", "receiptSlotConflict"],
    enumerate: ["intakeSmall"],
  },
  {
    file: "hosted",
    step: "step",
    holds: hosted,
    simulate: ["hosted", 2000, 40],
    enumerate: ["hostedSmall", "hostedPair"],
  },
  {
    file: "hosted",
    step: "stepSkew",
    holds: hosted,
    simulate: ["hosted", 300, 40],
    enumerate: ["hostedSmall"],
  },
  {
    file: "hosted",
    step: "stepInterleaved",
    holds: hosted,
    simulate: ["hosted", 300, 40],
    enumerate: ["hostedRace"],
  },
  {
    // The primary is restored without rows it had.
    file: "hosted",
    step: "stepRollback",
    holds: [...reserving, "exportKeepsReleased"],
    reaches: ["receiptMissingFromPrimary"],
    simulate: ["hosted", 300, 40],
    enumerate: ["hostedSmall"],
  },
  {
    // The archive loses objects.
    file: "hosted",
    step: "stepLoss",
    holds: [...reserving, "exportKeepsReleased", "releasedIsRetained"],
    simulate: ["hosted", 300, 40],
    enumerate: ["hostedSmall"],
  },
  {
    // Both at once: a board can then lack a released receipt, and a slot can be signed again.
    file: "hosted",
    step: "stepBoth",
    holds: without(reserving, "oneReceiptPerSlot"),
    reaches: ["exportDropsReceipt", "slotSignedTwice"],
    enumerate: ["hostedSmall"],
  },
  {
    file: "witness",
    step: "step",
    holds: [...witness, "shapeIsThreeOfFour"],
    simulate: ["witness", 200, 30],
    enumerate: ["witness"],
  },
  { file: "witness", step: "step", holds: witness, enumerate: ["witnessHonest"] },
  {
    // Two faulty witnesses of four: every two quorums no longer share an honest one.
    file: "witness",
    step: "step",
    holds: [],
    reaches: ["twoClosesCertified"],
    enumerate: ["witnessTwoFaulty"],
  },
  {
    // An honest witness loses its files.
    file: "witness",
    step: "stepRollback",
    holds: [],
    reaches: ["twoClosesCertified", "forkedPrefixesCertified", "reopenedAfterClose"],
    enumerate: ["witness"],
  },
  {
    file: "handoff",
    step: "step",
    holds: [...handoff, "cutoffSurvivesHandoff"],
    reaches: ["handoffCompleted"],
    simulate: ["handoff", 200, 40],
    enumerate: ["handoffSmall", "handoffSpare", "handoffTwice", "handoff"],
  },
  {
    // A copy of the primary takes traffic with the same token. It carries the instance too, so
    // a worker's retention and `halt` both accept it in place of the source.
    file: "handoff",
    step: "stepClone",
    holds: standing(
      "oneReleasingWriter",
      "staleDatabasesAreRetired",
      "reservedIsKept",
      "certificateCoversReservations",
      "sourceNeverStranded",
    ),
    reaches: [
      "twoServers",
      "reservationDiscarded",
      "certificateOmitsReservation",
      "sourceStranded",
      "sourceNotRetired",
    ],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSpare"],
  },
  {
    // The primary is restored to an earlier state of its own. A restored source is in service
    // again, whatever `halt` did to it.
    file: "handoff",
    step: "stepPrimaryRollback",
    holds: standing("reservedIsKept", "certificateCoversReservations", "staleDatabasesAreRetired"),
    reaches: ["reservationDiscarded", "certificateOmitsReservation", "sourceNotRetired"],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // The authority loses retained rows. A source that a lost `halt` retired can then lead it.
    file: "handoff",
    step: "stepAuthorityRollback",
    holds: standing(
      "successorStartsFromCertificate",
      "witnessedIsKept",
      "releasedIsRecorded",
      "sourceNeverStranded",
    ),
    reaches: ["receiptUnknownToAuthority", "sourceStranded"],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // A process signs and releases a receipt beside the gate.
    file: "handoff",
    step: "stepDirect",
    holds: standing("releasedIsRecorded"),
    reaches: ["receiptUnknownToAuthority"],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // The witnesses lose their cursors and nothing else fails.
    file: "handoff",
    step: "stepWitnessRollback",
    holds: standing("witnessedIsKept"),
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // The archive loses objects.
    file: "handoff",
    step: "stepArchiveLoss",
    holds: standing("recordsAreArchived"),
    reaches: ["recordMissingFromArchive"],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // The authority is restored along with the ballot database.
    file: "handoff",
    step: "stepRestore",
    holds: standing(...restored),
    reaches: ["acknowledgedReturnLost", "receiptUnknownToAuthority"],
    simulate: ["handoff", 40, 40],
    enumerate: ["handoffSmall", "handoffTwice"],
  },
  {
    // The same, and the archive loses objects. The witnesses still hold their cursors.
    file: "handoff",
    step: "stepRestoreAndLoss",
    holds: standing(...restored, "recordsAreArchived", "certificateKeepsReleased", "retainedOnce"),
    reaches: ["certificateDropsReceipt", "returnRetainedTwice"],
    enumerate: ["handoffSmall"],
  },
  {
    // The same, and the witnesses lose their cursors too. With two returns there are too many
    // states to visit, so this one is enumerated with one.
    file: "handoff",
    step: "stepRestoreUnwitnessed",
    holds: standing(
      ...restored,
      "recordsAreArchived",
      "certificateKeepsReleased",
      "retainedOnce",
      "certificateKeepsWitnessed",
    ),
    reaches: ["certificateDropsWitnessed"],
    enumerate: ["handoffTwice"],
  },
];
const tests = [
  ["frozen-count-handoff", "frozenCountHandoff"],
  ["count-prefix-ack", "countPrefixAck"],
  ["count-signer-fence", "countSignerFence"],
  ["guarded-tally", "guardedTally"],
  ["guarded-canvass", "guardedCanvass"],
  ["close-binding", "closeBinding"],
  ["guarded-close", "guardedClose"],
  ["guarded-freeze", "guardedFreeze"],
  ["reservation-journal", "reservationJournal"],
  ["guardian-exchange", "guardianExchange"],
  ["clock-retention", "clockRetention"],
  ["admission-window", "admissionWindow"],
  ["primary-loss", "primaryLoss"],
  ["writer-transfer", "writerTransfer"],
  ["retention", "retention"],
  ["assignment-recovery", "assignmentRecovery"],
  ["release", "release"],
  ["management", "management"],
  ["recording", "recording"],
  ["freeze", "freeze"],
  ["reissue", "reissue"],
  ["intake", "intake"],
  ["hosted", "hosted"],
  ["witness", "witness"],
  ["witness", "witnessTwoFaulty"],
  ["handoff", "handoff"],
] as const;
const files = [
  "frozen-count-handoff",
  "count-prefix-ack",
  "count-signer-fence",
  "guarded-tally",
  "guarded-canvass",
  "close-binding",
  "guarded-close",
  "guarded-freeze",
  "reservation-journal",
  "guardian-exchange",
  "clock-retention",
  "admission-window",
  "primary-loss",
  "writer-transfer",
  "retention",
  "assignment-recovery",
  "release",
  "management",
  "verifier",
  "admission",
  "intake",
  "hosted",
  "witness",
  "handoff",
  "recording",
  "freeze",
  "reissue",
];
/** Proved for every value of the constants of `witnessGeneral`, by proofs/witness.lean. */
const proved = ["oneCertifiedClose", "certifiedPrefixesOrdered", "closeExtendsCertifiedPrefixes"];

const verify = process.argv[2] === "verify";
/** An optional model name after the mode, and an optional step relation of that model after it:
    only those checks are run. */
const [only, relation] = process.argv.slice(verify ? 3 : 2);
if (only !== undefined && !files.includes(only))
  throw Error("unknown model " + only + ": expected one of " + files.join(", "));
if (relation !== undefined && !relations.some((r) => r.file === only && r.step === relation))
  throw Error("unknown step relation " + relation + " of " + String(only));
let failures = 0;
/** Runs one Quint command and prints one line: whether its output is the expected one. */
function check(file: string, label: string, args: readonly string[], expected: RegExp): void {
  if (only !== undefined && only !== file) return;
  const started = performance.now();
  const done = spawnSync(process.execPath, [quint, ...args], {
    cwd: specs,
    env: { ...process.env, PATH: path },
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  const text = done.stdout + done.stderr,
    passed = done.status === 0 && expected.test(text),
    states = /Explored (\d+) states/.exec(text)?.[1],
    seconds = ((performance.now() - started) / 1000).toFixed(0);
  const detail = (states === undefined ? "" : states + " states, ") + seconds + " s";
  console.log((passed ? "ok    " : "FAIL  ") + label + " (" + detail + ")");
  if (passed) return;
  failures++;
  console.log(text.slice(-2000));
}

for (const file of relation === undefined ? files : [])
  check(file, "typecheck " + file, ["typecheck", file + ".qnt"], /^/);
for (const [file, main] of relation === undefined ? tests : [])
  check(
    file,
    "test " + main,
    [
      "test",
      file + ".qnt",
      "--backend",
      "typescript",
      "--main",
      main,
      // Both of these modules also import the original recording scenarios.
      ...(file === "freeze" ? ["--match", "^freeze.*Test$"] : []),
      ...(file === "reissue"
        ? ["--match", "^(voteAgain|amendmentWins|ballotWins)Test$", "--seed", "0x5afe"]
        : []),
    ],
    /\d+ passing/,
  );
for (const { file, init, step, holds, reaches = [], simulate, enumerate } of relations) {
  if (relation !== undefined && relation !== step) continue;
  const model = file + ".qnt";
  const start = init ? ["--init", init] : [];
  if (!verify) {
    if (simulate === undefined || holds.length === 0) continue;
    const [main, samples, steps] = simulate;
    check(
      file,
      "simulate " + main + " " + step + ": " + String(samples) + " samples of " + String(steps),
      [
        "run",
        model,
        "--backend",
        "typescript",
        "--main",
        main,
        ...start,
        "--step",
        step,
        "--max-samples",
        String(samples),
        "--max-steps",
        String(steps),
        "--seed",
        "0x5afe",
        "--invariants",
        ...holds,
      ],
      /No violation found/,
    );
    continue;
  }
  for (const main of enumerate) {
    const veil = ["verify", model, "--backend", "veil", "--main", main, ...start, "--step", step];
    if (holds.length > 0)
      check(
        file,
        "every state of " + main + " " + step + ": " + String(holds.length) + " invariants",
        [...veil, "--invariants", ...holds],
        /No violation found/,
      );
    for (const name of main === enumerate[0] ? reaches : [])
      check(
        file,
        "reached in " + main + " " + step + ": " + name,
        [...veil, "--no-invariant", "--observation", name],
        new RegExp("Observed " + name),
      );
  }
}
if (verify && relation === undefined)
  check(
    "witness",
    "proof for every size: " + proved.join(", "),
    [
      "verify",
      "witness.qnt",
      "--backend",
      "veil",
      "--main",
      "witnessGeneral",
      "--proofs",
      "proofs/witness.lean",
      "--invariants",
      ...proved,
    ],
    new RegExp(
      proved.map((name) => "✓ " + name + " is proved\\n").join("") + ".*Every proof checks",
    ),
  );
console.log(
  failures === 0 ? "Every check gave the expected outcome" : String(failures) + " failed",
);
process.exitCode = failures === 0 ? 0 : 1;
