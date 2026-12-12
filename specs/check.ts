/* Runs every check of the Quint models and compares each outcome with the one written in the
   tables below. `node specs/check.ts` needs Node only: it typechecks the models, runs their
   scenario tests and simulates each step relation against the invariants that hold under it.
   `node specs/check.ts verify` needs the Veil backend, which `npx quint veil install` sets up: it
   visits every reachable state of the small instances, searches for each expected violation and
   checks the witness proof. Seeds, samples and steps are fixed, so a run is repeatable. */
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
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
const repairSafety = [
  "exactEvidence",
  "approvedPair",
  "durableFloor",
  "retainedFirst",
  "checkedReturn",
  "cutoffPreserved",
];
const deviceGrantSafety = ["orderedSpends", "gapBlocks", "bothRequired"];
const deviceCheckpointSafety = [...deviceGrantSafety, "checkpointOrder"];
const guardedSigning = ["oneSignature", "checkpointBeforeKey"];
const voterSigningSafety = [
  "oneGrant",
  "oneSignature",
  "spentFirst",
  "permanentSpend",
  "cachedCopy",
  "savedBeforeSend",
  "exactRetry",
  "receiptFirst",
];
const appendWinnerSafety = [
  "immutableWinner",
  "verifiedWinner",
  "noRedispatch",
  "exactEvidence",
  "currentWriter",
  "safePromotion",
];
const appendAckSafety = [
  "exactRequest",
  "retainedFirst",
  "currentAuthority",
  "gatedRelease",
  "noResigning",
];
const casesSafety = ["onePerRevision", "onePending", "approvedHead", "exactLookup"];
const displacementSafety = [
  "displacementRequired",
  "reviewedContext",
  "oneUse",
  "exactAmendment",
  "decisionRequired",
  "onTime",
  "separateBallot",
  "freezeStopsIntake",
  "freezeWaits",
  "currentRecoveryWriter",
  "releaseAfterAck",
  "transferBeforeCommit",
  "checkedAck",
];
const replacementSafety = [
  "oneUse",
  "exactAmendment",
  "decisionRequired",
  "currentRecoveryWriter",
  "usedAtPromotion",
  "cleanTransfer",
  "successorRecorded",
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
  "partialOnly",
  "oneWriter",
  "fenceBeforeMove",
  "currentSigner",
  "exactPrefix",
  "activationLast",
];
const frozenLossSafety = [
  ...frozenHandoffSafety,
  "separateDecision",
  "isolatedBeforeApproval",
  "oneDatabase",
  "exactRestore",
];
const prefixAckSafety = [
  "observedWinners",
  "boundedWinners",
  "exactOnUse",
  "ackHashes",
  "ackPhase",
];
const provisioningSafety = [
  "neverIssued",
  "beforeRequest",
  "singleClaim",
  "claimFirst",
  "sameIdentity",
  "activeWriter",
  "completePair",
  "requestFirst",
];
const checkpointSafety = [
  "boundRequest",
  "exactRetry",
  "currentWriter",
  "matchingCheckpoint",
  "grantBeforeUse",
  "orderedSignatures",
  "completeNote",
  "noDoubleIssue",
  "unresolvedStops",
];
const admissionSignerSafety = [
  ...checkpointSafety,
  "boundSigner",
  "activeOnly",
  "exactPending",
  "completeWinner",
  "retiredAfterCommit",
];
const closeSignerSafety = [
  "currentWriter",
  "exactStage",
  "durableGrant",
  "unresolvedStops",
  "retainedFirst",
  "atMostOneKeyCall",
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
  "frozenRecovery",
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
const pauseSafety = ["localChecks", "liveCheck", "stopSurvives", "noUseAfterStop"];
const distributionSafety = [
  "checkedWrite",
  "exactCopy",
  "bothRequired",
  "noStaleHandout",
  "pauseHolds",
];
const observerSafety = ["continuity", "exactReview", "readOnly", "paused", "exactCopy"];
const rosterBindingSafety = [
  "singleBinding",
  "terminal",
  "priorRequired",
  "exactCommit",
  "checkedRead",
  "currentRoles",
  "reviewedResolution",
];
const enrollmentSafety = [
  "independentFirst",
  "bothBeforeDispatch",
  "currentDispatch",
  "exactInspection",
  "noReissue",
];
const recoverySafety = [
  "evidenceKept",
  "currentKey",
  "currentRoster",
  "timely",
  "exactCopy",
  "currentAtClaim",
  "oneUse",
  "increasing",
];
const rosterSafety = ["durable", "signedPolicy", "timely", "oneUse", "increasing"];
const relations: Relation[] = [
  {
    file: "observer-pause",
    step: "step",
    holds: pauseSafety,
    reaches: ["beforeCommit"],
    simulate: ["observerPause", 1000, 30],
    enumerate: ["observerPause"],
  },
  {
    file: "observer-pause",
    step: "stepCached",
    holds: ["localChecks", "stopSurvives"],
    reaches: ["lostStop"],
    enumerate: ["observerPause"],
  },
  {
    file: "observer-pause",
    step: "stepRollback",
    holds: ["localChecks", "liveCheck"],
    reaches: ["lostStop"],
    enumerate: ["observerPause"],
  },
  {
    file: "observer-distribution",
    step: "step",
    holds: distributionSafety,
    simulate: ["observerDistribution", 1000, 30],
    enumerate: ["observerDistribution"],
  },
  {
    file: "observer-distribution",
    step: "stepLocal",
    holds: ["checkedWrite", "exactCopy"],
    reaches: ["lostPause", "missingEvidence", "staleHandout"],
    enumerate: ["observerDistribution"],
  },
  {
    file: "observer-distribution",
    step: "stepRollback",
    holds: ["checkedWrite", "exactCopy", "bothRequired"],
    reaches: ["lostPause", "staleHandout"],
    enumerate: ["observerDistribution"],
  },
  {
    file: "observer-review",
    step: "step",
    holds: observerSafety,
    reaches: ["hiddenSibling", "hiddenUpdate"],
    simulate: ["observerReview", 1000, 30],
    enumerate: ["observerReview"],
  },
  {
    file: "observer-review",
    step: "stepRevision",
    holds: without(observerSafety, "continuity", "exactReview"),
    reaches: ["switched"],
    enumerate: ["observerReview"],
  },
  {
    file: "observer-review",
    step: "stepDigest",
    holds: without(observerSafety, "exactCopy"),
    reaches: ["substituted"],
    enumerate: ["observerReview"],
  },
  {
    file: "roster-binding",
    step: "step",
    holds: rosterBindingSafety,
    simulate: ["rosterBinding", 1000, 30],
    enumerate: ["rosterBinding"],
  },
  {
    file: "roster-binding",
    step: "stepLocal",
    holds: without(rosterBindingSafety, "terminal"),
    reaches: ["reopened"],
    enumerate: ["rosterBinding"],
  },
  {
    file: "roster-binding",
    step: "stepRollback",
    holds: without(rosterBindingSafety, "singleBinding", "terminal"),
    reaches: ["replaced"],
    enumerate: ["rosterBinding"],
  },
  {
    file: "roster-binding",
    step: "stepLive",
    holds: without(rosterBindingSafety, "reviewedResolution"),
    reaches: ["liveOnly", "copiedReview"],
    enumerate: ["rosterBinding"],
  },
  {
    file: "roster-enrollment",
    step: "step",
    holds: enrollmentSafety,
    simulate: ["rosterEnrollment", 1000, 30],
    enumerate: ["rosterEnrollment"],
  },
  {
    file: "roster-enrollment",
    step: "stepLocalFirst",
    holds: without(enrollmentSafety, "independentFirst"),
    reaches: ["orphanedLocal"],
    enumerate: ["rosterEnrollment"],
  },
  {
    file: "roster-enrollment",
    step: "stepEarly",
    holds: without(enrollmentSafety, "bothBeforeDispatch"),
    reaches: ["unrecordedDispatch"],
    enumerate: ["rosterEnrollment"],
  },
  {
    file: "roster-recovery",
    step: "step",
    holds: recoverySafety,
    simulate: ["rosterRecovery", 1000, 30],
    enumerate: ["rosterRecovery"],
  },
  {
    file: "roster-recovery",
    step: "stepCached",
    holds: without(recoverySafety, "currentKey"),
    reaches: ["oldDispatch"],
    enumerate: ["rosterRecovery"],
  },
  {
    file: "roster-recovery",
    step: "stepReset",
    holds: without(recoverySafety, "increasing"),
    reaches: ["resetFloor"],
    enumerate: ["rosterRecovery"],
  },
  {
    file: "roster-recovery",
    step: "stepRollback",
    holds: ["timely", "exactCopy", "currentAtClaim"],
    reaches: ["repeatedClaim", "revivedKey"],
    enumerate: ["rosterRecovery"],
  },
  {
    file: "roster-approval",
    step: "step",
    holds: rosterSafety,
    simulate: ["rosterApproval", 1000, 30],
    enumerate: ["rosterApproval"],
  },
  {
    file: "roster-approval",
    step: "stepCached",
    holds: without(rosterSafety, "increasing"),
    reaches: ["staleRevision", "equalRevision"],
    enumerate: ["rosterApproval"],
  },
  {
    file: "roster-approval",
    step: "stepUnpinned",
    holds: without(rosterSafety, "signedPolicy"),
    reaches: ["policySwap", "unsignedAlias"],
    enumerate: ["rosterApproval"],
  },
  {
    file: "roster-approval",
    step: "stepClock",
    holds: without(rosterSafety, "timely"),
    reaches: ["expiredGrant"],
    enumerate: ["rosterApproval"],
  },
  {
    file: "roster-approval",
    step: "stepLate",
    holds: ["signedPolicy", "timely"],
    reaches: ["lostRetry"],
    enumerate: ["rosterApproval"],
  },
  {
    file: "signer-provisioning",
    step: "step",
    holds: provisioningSafety,
    simulate: ["signerProvisioning", 1000, 40],
    enumerate: ["signerProvisioning"],
  },
  {
    file: "signer-provisioning",
    step: "stepEmpty",
    holds: without(provisioningSafety, "neverIssued", "claimFirst", "sameIdentity"),
    reaches: ["reusedEmpty", "secondIdentity"],
    enumerate: ["signerProvisioning"],
  },
  {
    file: "signer-provisioning",
    step: "stepLate",
    holds: without(provisioningSafety, "claimFirst", "sameIdentity"),
    reaches: ["lateDecision", "secondIdentity"],
    enumerate: ["signerProvisioning"],
  },
  {
    file: "signer-provisioning",
    step: "stepCached",
    holds: without(provisioningSafety, "activeWriter"),
    reaches: ["revokedPublication", "revokedUse"],
    enumerate: ["signerProvisioning"],
  },
  {
    file: "signer-provisioning",
    step: "stepRollback",
    holds: without(provisioningSafety, "singleClaim", "sameIdentity"),
    reaches: ["unanchoredRival", "secondIdentity"],
    enumerate: ["signerProvisioning"],
  },
  {
    file: "admission-signer",
    init: "initAdmission",
    step: "stepAdmission",
    holds: admissionSignerSafety,
    simulate: ["admissionSigner", 1000, 40],
    enumerate: ["admissionSigner"],
  },
  {
    file: "admission-signer",
    init: "initAdmission",
    step: "stepSerial",
    holds: without(admissionSignerSafety, "boundSigner", "matchingCheckpoint"),
    reaches: ["replacedFile", "splitResume"],
    enumerate: ["admissionSigner"],
  },
  {
    file: "admission-signer",
    init: "initAdmission",
    step: "stepGrant",
    holds: without(admissionSignerSafety, "noDoubleIssue", "unresolvedStops"),
    reaches: ["repeatedWitness"],
    enumerate: ["admissionSigner"],
  },
  {
    file: "admission-signer",
    init: "initAdmission",
    step: "stepFence",
    holds: without(admissionSignerSafety, "currentWriter", "activeOnly"),
    reaches: ["fencedUse", "staleSave"],
    enumerate: ["admissionSigner"],
  },
  {
    file: "admission-signer",
    init: "initAdmission",
    step: "stepEarly",
    holds: without(admissionSignerSafety, "retiredAfterCommit"),
    reaches: ["earlyRetirement"],
    enumerate: ["admissionSigner"],
  },
  {
    file: "checkpoint-signer",
    step: "step",
    holds: checkpointSafety,
    simulate: ["checkpointSigner", 1000, 40],
    enumerate: ["checkpointSigner"],
  },
  {
    file: "checkpoint-signer",
    step: "stepDrift",
    holds: without(checkpointSafety, "boundRequest", "exactRetry"),
    reaches: ["resampled", "substituted", "changedIntake"],
    enumerate: ["checkpointSigner"],
  },
  {
    file: "checkpoint-signer",
    step: "stepRetry",
    holds: without(checkpointSafety, "noDoubleIssue", "unresolvedStops"),
    reaches: ["repeatedWitness"],
    enumerate: ["checkpointSigner"],
  },
  {
    file: "checkpoint-signer",
    step: "stepCached",
    holds: without(checkpointSafety, "currentWriter"),
    reaches: ["fencedUse", "fencedRelease"],
    enumerate: ["checkpointSigner"],
  },
  {
    file: "checkpoint-signer",
    step: "stepUnchecked",
    holds: without(checkpointSafety, "orderedSignatures", "completeNote"),
    reaches: ["invalidIntake", "earlyRelease"],
    enumerate: ["checkpointSigner"],
  },
  {
    file: "voting-signer",
    step: "step",
    holds: closeSignerSafety,
    simulate: ["votingSigner", 1000, 40],
    enumerate: ["votingSigner"],
  },
  {
    file: "voting-signer",
    step: "stepRetry",
    holds: without(closeSignerSafety, "unresolvedStops", "atMostOneKeyCall"),
    reaches: ["reopenedGrant", "doubleIssue"],
    enumerate: ["votingSigner"],
  },
  {
    file: "voting-signer",
    step: "stepCached",
    holds: without(closeSignerSafety, "currentWriter"),
    reaches: ["fencedCall", "fencedReply"],
    enumerate: ["votingSigner"],
  },
  {
    file: "voting-signer",
    step: "stepEarly",
    holds: without(closeSignerSafety, "retainedFirst", "unresolvedStops"),
    reaches: ["unretainedReply"],
    enumerate: ["votingSigner"],
  },
  {
    file: "voting-signer",
    init: "initCanvass",
    step: "stepCanvass",
    holds: [...closeSignerSafety, "exactVotingRow"],
    simulate: ["canvassSigner", 1000, 40],
    enumerate: ["canvassSigner"],
  },
  {
    file: "voting-signer",
    init: "initCanvass",
    step: "stepHeadOnly",
    holds: closeSignerSafety,
    reaches: ["otherWinner", "wrongStatement", "unacknowledged"],
    enumerate: ["canvassSigner"],
  },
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
    reaches: ["forkTransferred", "middleTransferred"],
    enumerate: ["frozenCountHandoff"],
  },
  {
    file: "frozen-count-handoff",
    step: "stepAnyCount",
    holds: without(frozenHandoffSafety, "partialOnly"),
    reaches: ["emptyApproved", "completeApproved"],
    enumerate: ["frozenCountHandoff"],
  },
  {
    file: "frozen-count-handoff",
    init: "initLoss",
    step: "stepLoss",
    holds: frozenLossSafety,
    simulate: ["frozenPrimaryLoss", 1000, 40],
    enumerate: ["frozenPrimaryLoss"],
  },
  {
    file: "frozen-count-handoff",
    init: "initLoss",
    step: "stepWriterOnly",
    holds: without(frozenLossSafety, "isolatedBeforeApproval", "oneDatabase"),
    reaches: ["bothDatabasesUsed"],
    enumerate: ["frozenPrimaryLoss"],
  },
  {
    file: "frozen-count-handoff",
    init: "initLoss",
    step: "stepFrozenHead",
    holds: without(frozenLossSafety, "exactRestore"),
    reaches: ["admissionLost", "guardianChanged"],
    enumerate: ["frozenPrimaryLoss"],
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
    file: "channel-precedence",
    step: "step",
    holds: ["pinnedSelection", "frozenRuling", "exactPublicCount", "releaseAgreesWithOffice"],
    reaches: [
      "provisionalWins",
      "remoteWins",
      "publiclyValidWrongTarget",
      "publiclyValidWrongReason",
    ],
    simulate: ["channelPrecedence", 1000, 30],
    enumerate: ["channelPrecedence"],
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
    file: "clock-repair",
    step: "step",
    holds: repairSafety,
    simulate: ["clockRepair", 1000, 30],
    enumerate: ["clockRepair"],
  },
  {
    file: "clock-repair",
    step: "stepHistory",
    holds: without(repairSafety, "exactEvidence"),
    reaches: ["missingSlot", "otherSignature"],
    enumerate: ["clockRepair"],
  },
  {
    file: "clock-repair",
    step: "stepStale",
    holds: without(repairSafety, "approvedPair"),
    reaches: ["reusedReview"],
    enumerate: ["clockRepair"],
  },
  {
    file: "clock-repair",
    step: "stepRewind",
    holds: without(repairSafety, "durableFloor", "checkedReturn", "cutoffPreserved"),
    reaches: ["erasedCutoff"],
    enumerate: ["clockRepair"],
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
    file: "guarded-restart",
    step: "step",
    holds: [...guardedSigning, "oneOpener", "grantBeforeOpen", "onlyWinnerSigns"],
    reaches: ["honestSignature"],
    simulate: ["guardedRestart", 1000, 40],
    enumerate: ["guardedRestart"],
  },
  {
    file: "guarded-restart",
    step: "stepBypass",
    holds: guardedSigning,
    reaches: ["openedWithoutGrant"],
    enumerate: ["guardedRestart"],
  },
  {
    file: "guarded-restart",
    step: "stepMissingGrant",
    holds: guardedSigning,
    reaches: ["replayedOpening"],
    enumerate: ["guardedRestart"],
  },
  {
    file: "device-grants",
    step: "step",
    holds: [...deviceGrantSafety, "oneGrant", "oneCall", "spentMarker"],
    simulate: ["deviceGrants", 1000, 40],
    enumerate: ["deviceGrants"],
  },
  {
    file: "device-grants",
    step: "stepRestore",
    holds: deviceGrantSafety,
    reaches: ["doubleUse"],
    enumerate: ["deviceGrants"],
  },
  {
    file: "device-grants",
    step: "stepCheckpoint",
    holds: [...deviceCheckpointSafety, "oneCall", "oneSpend", "callerOnly", "lostBlocks"],
    simulate: ["deviceGrants", 1000, 40],
    enumerate: ["deviceGrants"],
  },
  {
    file: "device-grants",
    step: "stepCheckpointRestore",
    holds: deviceCheckpointSafety,
    reaches: ["doubleUse"],
    enumerate: ["deviceGrants"],
  },
  {
    file: "draft-check",
    step: "step",
    holds: [
      "committedBeforeChoice",
      "oneCompletion",
      "exclusiveChoice",
      "discardedAfterCheck",
      "exactCheck",
      "cancelledCannotComplete",
      "releaseAfterRetirement",
      "disclosureIsTerminal",
    ],
    reaches: [
      "freshCastAfterCheck",
      "mismatchFound",
      "freshCastAfterCancel",
      "freshCastAfterDisclosure",
      "interruptedDisclosure",
    ],
    simulate: ["draftCheck", 1000, 30],
    enumerate: ["draftCheck"],
  },
  {
    file: "voter-signing",
    step: "step",
    holds: voterSigningSafety,
    simulate: ["voterSigning", 1000, 40],
    enumerate: ["voterSigning"],
  },
  {
    file: "voter-signing",
    step: "stepLate",
    holds: without(voterSigningSafety, "oneGrant", "oneSignature", "spentFirst", "permanentSpend"),
    reaches: ["unspentSignature", "doubleUse"],
    enumerate: ["voterSigning"],
  },
  {
    file: "voter-signing",
    step: "stepSplit",
    holds: without(voterSigningSafety, "oneGrant", "oneSignature"),
    reaches: ["doubleUse"],
    enumerate: ["voterSigning"],
  },
  {
    file: "voter-signing",
    step: "stepRestore",
    holds: without(voterSigningSafety, "oneGrant", "oneSignature", "permanentSpend"),
    reaches: ["doubleUse"],
    enumerate: ["voterSigning"],
  },
  {
    file: "voter-signing",
    step: "stepSend",
    holds: without(voterSigningSafety, "savedBeforeSend"),
    reaches: ["lostPacket"],
    enumerate: ["voterSigning"],
  },
  {
    file: "append-winner",
    step: "step",
    holds: appendWinnerSafety,
    simulate: ["appendWinner", 1000, 30],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-winner",
    step: "stepSerial",
    holds: without(appendWinnerSafety, "immutableWinner"),
    reaches: ["overwritten"],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-winner",
    step: "stepRepeat",
    holds: without(appendWinnerSafety, "noRedispatch"),
    reaches: ["calledAgain"],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-winner",
    step: "stepUnchecked",
    holds: without(appendWinnerSafety, "verifiedWinner"),
    reaches: ["unverified"],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-winner",
    step: "stepHead",
    holds: without(appendWinnerSafety, "exactEvidence"),
    reaches: ["changedCredential", "changedNote"],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-winner",
    step: "stepStale",
    holds: without(appendWinnerSafety, "currentWriter", "safePromotion"),
    reaches: ["fencedSave", "carriedPending"],
    enumerate: ["appendWinner"],
  },
  {
    file: "append-ack",
    step: "step",
    holds: appendAckSafety,
    simulate: ["appendAck", 1000, 30],
    enumerate: ["appendAck"],
  },
  {
    file: "append-ack",
    step: "stepHeadOnly",
    holds: without(appendAckSafety, "exactRequest"),
    reaches: ["alteredSlot"],
    enumerate: ["appendAck"],
  },
  {
    file: "append-ack",
    step: "stepEarly",
    holds: without(appendAckSafety, "retainedFirst"),
    reaches: ["missingRetention"],
    enumerate: ["appendAck"],
  },
  {
    file: "append-ack",
    step: "stepStale",
    holds: without(appendAckSafety, "currentAuthority"),
    reaches: ["fencedAck"],
    enumerate: ["appendAck"],
  },
  {
    // Proposed approval of one exact amendment after a displaced ballot.
    file: "displacement-approval",
    step: "step",
    holds: displacementSafety,
    simulate: ["displacementApproval", 1000, 40],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-cases",
    step: "step",
    holds: casesSafety,
    simulate: ["displacementCases", 1000, 25],
    enumerate: ["displacementCases"],
  },
  {
    file: "displacement-cases",
    step: "stepCaseOnly",
    holds: without(casesSafety, "onePerRevision"),
    reaches: ["freshDuplicate"],
    enumerate: ["displacementCases"],
  },
  {
    file: "displacement-cases",
    step: "stepBytesOnly",
    holds: without(casesSafety, "exactLookup"),
    reaches: ["aliasRelease"],
    enumerate: ["displacementCases"],
  },
  {
    file: "displacement-approval",
    step: "stepAbsence",
    holds: without(displacementSafety, "displacementRequired"),
    reaches: ["absenceApproved", "forkApproved"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepCached",
    holds: without(displacementSafety, "reviewedContext", "oneUse"),
    reaches: ["doubleUse", "staleReview"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepSubstitute",
    holds: without(displacementSafety, "exactAmendment"),
    reaches: ["changedPacket"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepJournal",
    holds: without(displacementSafety, "decisionRequired"),
    reaches: ["lostDecision"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepTime",
    holds: without(displacementSafety, "onTime", "separateBallot"),
    reaches: ["expiredReview", "inheritedTime", "manualExpiryIgnored"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepFrozen",
    holds: without(displacementSafety, "freezeStopsIntake"),
    reaches: ["frozenApproval", "frozenBallot"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepEarlyFreeze",
    holds: without(displacementSafety, "freezeWaits"),
    reaches: ["frozePending"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepUnfenced",
    holds: without(displacementSafety, "currentRecoveryWriter"),
    reaches: ["retiredFinish", "retiredReturn"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepEarlyRelease",
    holds: without(displacementSafety, "releaseAfterAck"),
    reaches: ["unacknowledgedReturn"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepCommittedTransfer",
    holds: without(displacementSafety, "transferBeforeCommit"),
    reaches: ["transferredCommit"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    step: "stepUncheckedAck",
    holds: without(displacementSafety, "checkedAck"),
    reaches: ["uncheckedRecovery"],
    enumerate: ["displacementApproval"],
  },
  {
    file: "displacement-approval",
    init: "initReplacement",
    step: "stepReplacement",
    holds: replacementSafety,
    simulate: ["displacementHandoff", 1000, 25],
    enumerate: ["displacementHandoff"],
  },
  {
    file: "displacement-approval",
    init: "initReplacement",
    step: "stepTrustBackup",
    holds: without(replacementSafety, "cleanTransfer"),
    reaches: ["lostSignerTransfer", "lostNoteTransfer"],
    enumerate: ["displacementHandoff"],
  },
  {
    file: "displacement-approval",
    init: "initReplacement",
    step: "stepIgnoreSuccessor",
    holds: without(replacementSafety, "successorRecorded"),
    reaches: ["missingSuccessorCommit"],
    enumerate: ["displacementHandoff"],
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
    file: "assignment-recovery",
    init: "initSigner",
    step: "stepSigner",
    holds: ["currentServiceOnly", "noStaleGrants", "onlyAssignedAccount", "pendingEvidence"],
    simulate: ["assignmentSigner", 1000, 20],
    enumerate: ["assignmentSigner"],
  },
  {
    file: "assignment-recovery",
    init: "initSigner",
    step: "stepRolesOnly",
    holds: ["currentServiceOnly", "noStaleGrants", "onlyAssignedAccount"],
    reaches: ["successorWithoutSigner"],
    enumerate: ["assignmentSigner"],
  },
  {
    file: "access-withdrawal",
    step: "step",
    holds: ["localChecks", "exactRecord", "withdrawalSurvives", "currentOnly"],
    simulate: ["accessWithdrawal", 1000, 30],
    enumerate: ["accessWithdrawal"],
  },
  {
    file: "access-withdrawal",
    step: "stepSerial",
    holds: ["localChecks", "withdrawalSurvives"],
    reaches: ["revived"],
    enumerate: ["accessWithdrawal"],
  },
  {
    file: "access-withdrawal",
    step: "stepRollback",
    holds: ["localChecks", "exactRecord"],
    reaches: ["revived"],
    enumerate: ["accessWithdrawal"],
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
];
const tests = [
  ["frozen-count-handoff", "frozenCountHandoff"],
  ["frozen-count-handoff", "frozenPrimaryLoss"],
  ["count-prefix-ack", "countPrefixAck"],
  ["count-signer-fence", "countSignerFence"],
  ["guarded-tally", "guardedTally"],
  ["channel-precedence", "channelPrecedence"],
  ["guarded-canvass", "guardedCanvass"],
  ["close-binding", "closeBinding"],
  ["guarded-close", "guardedClose"],
  ["voting-signer", "votingSigner"],
  ["voting-signer", "canvassSigner"],
  ["admission-signer", "admissionSigner"],
  ["checkpoint-signer", "checkpointSigner"],
  ["signer-provisioning", "signerProvisioning"],
  ["guarded-freeze", "guardedFreeze"],
  ["reservation-journal", "reservationJournal"],
  ["guardian-exchange", "guardianExchange"],
  ["clock-retention", "clockRetention"],
  ["clock-repair", "clockRepair"],
  ["admission-window", "admissionWindow"],
  ["primary-loss", "primaryLoss"],
  ["writer-transfer", "writerTransfer"],
  ["retention", "retention"],
  ["draft-check", "draftCheck"],
  ["voter-signing", "voterSigning"],
  ["device-grants", "deviceGrants"],
  ["guarded-restart", "guardedRestart"],
  ["append-winner", "appendWinner"],
  ["append-ack", "appendAck"],
  ["displacement-approval", "displacementApproval"],
  ["displacement-approval", "displacementHandoff"],
  ["displacement-cases", "displacementCases"],
  ["assignment-recovery", "assignmentRecovery"],
  ["assignment-recovery", "assignmentSigner"],
  ["access-withdrawal", "accessWithdrawal"],
  ["release", "release"],
  ["roster-approval", "rosterApproval"],
  ["roster-enrollment", "rosterEnrollment"],
  ["observer-review", "observerReview"],
  ["observer-distribution", "observerDistribution"],
  ["observer-pause", "observerPause"],
  ["roster-binding", "rosterBinding"],
  ["roster-recovery", "rosterRecovery"],
  ["management", "management"],
  ["recording", "recording"],
  ["freeze", "freeze"],
  ["reissue", "reissue"],
  ["witness", "witness"],
  ["witness", "witnessTwoFaulty"],
] as const;
// Balance whole models across runners. This keeps scenarios, counterexamples
// and the universal witness proof with the model they exercise.
const groups: [string[], string[], string[]] = [
  [
    "frozen-count-handoff",
    "append-winner",
    "draft-check",
    "voter-signing",
    "device-grants",
    "guarded-restart",
    "signer-provisioning",
    "count-prefix-ack",
    "guarded-close",
    "guardian-exchange",
    "clock-retention",
    "clock-repair",
    "reissue",
    "roster-approval",
    "roster-recovery",
    "roster-enrollment",
    "roster-binding",
    "release",
  ],
  [
    "guarded-tally",
    "checkpoint-signer",
    "count-signer-fence",
    "close-binding",
    "admission-window",
    "primary-loss",
    "recording",
    "displacement-approval",
    "displacement-cases",
    "assignment-recovery",
    "access-withdrawal",
    "management",
  ],
  [
    "witness",
    "observer-review",
    "observer-distribution",
    "observer-pause",
    "admission-signer",
    "append-ack",
    "channel-precedence",
    "guarded-canvass",
    "voting-signer",
    "guarded-freeze",
    "reservation-journal",
    "freeze",
    "retention",
    "writer-transfer",
  ],
];
const files = groups.flat();
assert.deepEqual(
  files.map((file) => file + ".qnt").toSorted(),
  readdirSync(specs)
    .filter((file) => file.endsWith(".qnt"))
    .toSorted(),
  "assign each Quint model to exactly one group",
);
for (const { file } of relations) assert(files.includes(file), "unknown relation model " + file);
for (const [file] of tests) assert(files.includes(file), "unknown scenario model " + file);
/** Proved for every value of the constants of `witnessGeneral`, by proofs/witness.lean. */
const proved = ["oneCertifiedClose", "certifiedPrefixesOrdered", "closeExtendsCertifiedPrefixes"];

const verify = process.argv[2] === "verify";
/** An optional model name after the mode, and an optional step relation of that model after it:
    only those checks are run. */
const filters = process.argv.slice(verify ? 3 : 2);
const grouped = verify && filters[0]?.startsWith("--group=");
const group = grouped
  ? groups.find((_, i) => filters[0] === "--group=" + String(i + 1))
  : undefined;
if (grouped && (!group || filters.length !== 1))
  throw Error("expected verify --group=1, 2 or 3 alone");
const [only, relation] = grouped ? [] : filters;
if (only !== undefined && !files.includes(only))
  throw Error("unknown model " + only + ": expected one of " + files.join(", "));
if (relation !== undefined && !relations.some((r) => r.file === only && r.step === relation))
  throw Error("unknown step relation " + relation + " of " + String(only));
let failures = 0;
/** Runs one Quint command and prints one line: whether its output is the expected one. */
function check(file: string, label: string, args: readonly string[], expected: RegExp): void {
  if (group && !group.includes(file)) return;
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
      // Run only the new scenarios in modules that also import existing tests.
      ...(main === "frozenPrimaryLoss" ? ["--match", "^loss.*Test$"] : []),
      ...(main === "admissionSigner" ? ["--match", "^admission.*Test$"] : []),
      ...(main === "assignmentSigner" ? ["--match", "^signer.*Test$"] : []),
      ...(main === "canvassSigner" ? ["--match", "^canvass.*Test$"] : []),
      ...(main === "displacementHandoff" ? ["--match", "^replacement.*Test$"] : []),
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
