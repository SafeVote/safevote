// Regenerate the synthetic signed views from the repository root after make build:
// node tests/generate-views.ts > build/views.txt
// --displacement-cases adds signed rival and later replacements to --revision-rivals.
// --revision-rivals also emits the common checkpoint before the two revision-2 ballots.
// --guarded-revision-rivals receives four public keys and emits unsigned checkpoint texts
// so each guarded trial signs only its own branch.
// node tests/generate-views.ts --witnessed-opening  # ephemeral input to WitnessedOpening.lean
// --wire-history signs three pairs of opening and amendment histories for tests/wire-history.ts.
// --privacy-worlds holds the original election and ballots fixed and swaps who returns.
// --pending-branches emits the exact submissions and signed histories before closing.
// --dispute-branches emits witnessed admissions and ordinary completed tallies for the same roll.
// --platform-ballot exchanges two public challenges and three assertions with a browser fixture.
// --platform-service also serves one session of operator signature requests on stdin.
// --scan-policy POLICY emits the two pins and an SVA1 packet for tests/IndexedRoll.lean.
// node tests/generate-views.ts --multi > build/multi.txt
// node tests/generate-views.ts --closed > build/closed.txt
// --mix-opening appends two signed mix stages and both guardian openings to that election.
// --witnessed-shuffle-opening also proves both shuffles and emits the original ciphertext rows.
// --timed-intake exchanges a signed three-voter history and two observed intake decisions as JSON lines.
// --open-unit shuffles the two actually counted city ballots and signs both sum and open counts.
// --open-empty closes the same contest without a cast and signs both zero-turnout count rows.
// --open-districts 1|2 signs different voting styles with two separate mix units or a merged unit.
// --open-export uses one ballot style for both voters and signs supplied export digests.
// --open-unit-write-in good|omitted|displaced signs a shuffle over counted marks and text.
// --open-unit-write-in mix-file witnesses two file-backed stages and both guardian openings.
// --open-unit-write-in mix-reports follows those stages through the signed sum and reported count.
// --open-unit-report-faults emits a compact public capture for tests/wire-open-faults.ts.
// --open-unit-substituted signs the same tracker list but mixes the superseded West ballot.
// --open-plaintext tests independently signed sparse text, mark, certificate and fingerprint claims.
// node tests/generate-views.ts --tally > build/tally.txt
// node tests/generate-views.ts --refusal-sections checks signed SVT1 refusal precedence.
// node tests/generate-views.ts --districts > build/districts.txt
// --two-contest and --many-contest N receive four public keys on stdin.
// --scheduled-districts signs the handoff fixture for the [100, 200) clock tests.
// --populated-count N is used by the one-ballot count benchmark; --witnessed emits the final SVT1.
// --rule-disjoint counts one West library vote and one East city vote in separate styles.
// --rule-combination INDEX emits the signed lock, final SVT1 and both pins for one registry case.
// Add --quorums W C [short-voting|short-canvass|short-count] for two three-member panels.
// Add --guardians G K INDICES for a K-of-G ceremony and those one-based decryption shares.
// --registered also signs a misattributed count over the identical counted ballot and shares.
// --count-key-roster 1|2 emits a signed close with two canvass authorities.
// --county-history 2 emits the pins and closed SVT1 for two single-cast, five-column ballots.
// --county-history N DIR uses the compiled packet sealer and writes the binary history and anchors.
// --county-packet 2|65 DIR carries that same election through a signed events export.
// --county-aligned 65 DIR aligns both mixers, both guardians and five ballot reports at 16 rows.
// --county-files 65|48898 DIR writes detached files with 16 or 2,048 rows per range.
// --voting-key-roster 1|2 emits a witnessed admission and voting-close signatures.
// node tests/generate-views.ts --opening-quorum  # intake + three witness public keys on stdin
// node tests/generate-views.ts --witness-quorums > build/witness-quorums.txt
// --guarded-scale N takes four public keys for the loopback poll load test.
// --index-trial last-counts|extended|reissue OUTDIR takes the same keys for signed
// 254/255-row history templates, a checkpoint fork, the final ballot and its successor.
// node tests/generate-views.ts --scale 16  # optional last argument is a new output directory
// --scale-v2 and --scale-v3 use the same workload with one or two published predecessors.
// node tests/generate-views.ts --definition-amend > build/definition-amend.txt
// node tests/generate-views.ts --practice-reissue > build/practice-reissue.txt
// node tests/generate-views.ts --fresh-recording  # in-memory rehearsal, no fixture written
// node tests/generate-views.ts --fresh-empty      # separately keyed zero-turnout election
// node tests/generate-views.ts --amended-audit > build/amended-audit.txt
// node tests/generate-views.ts --amended-close > build/amended-close.txt  # through both closes
// node tests/generate-views.ts --amended-tally > build/amended-close.txt  # include count cases
// node tests/generate-views.ts --mixed-amended-tally > build/mixed-amended-tally.txt
// node tests/generate-views.ts --restored-amended-tally > build/restored-amended-tally.txt
// Append --disputes to include fresh pre-close checkpoints and signed forks.
// Review the generated evidence with the matching compiled Lean tests before replacing a fixture.
// Every run creates a new test election. No signing key is serialized.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes as freshBytes } from "node:crypto";
import { fixedVectors } from "./sig/fixed-vectors.ts";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import type { Operators } from "../remote/format2/operator.ts";
import { runPublicVerifier } from "../clients/typescript/public-input.ts";
import { decode, encode, type Value } from "./reference/cbor.ts";
import {
  printCheckpoint,
  printNote,
  readCheckpoint,
  readNote,
  sha256,
  treeHash,
} from "./reference/log.ts";
import {
  prepareVotingClose,
  prepareCanvassClose,
  proposeClose,
  checkClose,
  proposeCount,
  checkCount,
} from "../remote/format2/close.ts";
import { ruleCombinations } from "./registry-combinations.ts";
import { frameDefinition, type DefinitionView } from "./definition-fixture.ts";
import { G, P, Q, pow } from "./reference/group.ts";
import { bigEndian, fromBigEndian, hex } from "./sig/harness.ts";
import { frameAmendedTally } from "./amended-tally-fixture.ts";
import { frameAmendedCanvass } from "./closed-amended-fixture.ts";
import { amendedFixture, frameAdmissions } from "./amended-fixture.ts";
import {
  checkEmptyTally,
  freshCheckpoints,
  freshHistory,
  freshVoter,
  prepareCount,
} from "./fresh-recording.ts";
import { fieldsOf, item, parse, textOf } from "./helpers.ts";
import { makeComposite } from "./log/checkpoint.ts";
import { fixtureKey } from "./sig/composite.ts";
import { frameElection, frameTally } from "./tally-fixture.ts";

const options = process.argv.slice(2);
const fixed = options[0] === "--fixed-vectors" ? fixedVectors(options.slice(1)) : undefined;
if (fixed) options.shift();
const randomBytes = fixed?.bytes ?? freshBytes;
const makeKey = fixed?.key ?? fixtureKey;
const guardianApproval = options.length === 3 && options[0] === "--guardian-approval";
const guardianTransport =
  guardianApproval || (options.length === 1 && options[0] === "--guardian-transport");
const privacyWorlds = options.length === 1 && options[0] === "--privacy-worlds";
const pendingBranches = options.length === 1 && options[0] === "--pending-branches";
const disputeBranches =
  pendingBranches || (options.length === 1 && options[0] === "--dispute-branches");
const guardedRivals = options.length === 1 && options[0] === "--guarded-revision-rivals";
const displacementCases = options.length === 1 && options[0] === "--displacement-cases";
const revisionRivals =
  displacementCases ||
  guardedRivals ||
  (options.length === 1 && options[0] === "--revision-rivals");
// The caller supplies test policy references before the ceremony and lock are signed.
const platformService = options.length === 1 && options[0] === "--platform-service";
const platformBallot =
  platformService || (options.length === 1 && options[0] === "--platform-ballot");
const presetTally = options[0] === "--preset-tally";
const presetCase =
  presetTally || options[0] === "--preset-definition" ? item(options, 1) : undefined;
if (presetCase !== undefined)
  assert(
    options.length === 2 &&
      (presetTally
        ? ["good", "fixed", "omitted", "misordered"]
        : ["good", "fixed", "unbound"]
      ).includes(presetCase),
  );
const enrollmentTransition = options[0] === "--ballot-rp-transition" && options.length === 3;
const enrollmentPolicy = options[0] === "--ballot-rp-opening" && options.length <= 3;
const unknownHandle =
  options.length === 2 && options[0] === "--wire-history" && options[1] === "--unknown-handle";
const voteForOne =
  fixed &&
  options.length === 2 &&
  options[0] === "--wire-history" &&
  options[1] === "--vote-for-one";
const wireHistory =
  voteForOne || unknownHandle || (options.length === 1 && options[0] === "--wire-history");
const independentOpening = options.length <= 2 && options[0] === "--independent-opening";
const deviceInclusion = options[0] === "--device-inclusion";
const deviceReceived = deviceInclusion ? Number(options[4] ?? 15) : undefined;
if (deviceReceived !== undefined) {
  assert(options.length === 4 || options.length === 5);
  assert(Number.isSafeInteger(deviceReceived) && deviceReceived >= 5);
}
const timedIntake = options.length === 1 && options[0] === "--timed-intake";
const intakeReplies = options.length === 1 && options[0] === "--intake-replies";
const openingSignatures = options.length === 1 && options[0] === "--opening-signatures";
const witnessedOpening =
  enrollmentTransition ||
  enrollmentPolicy ||
  independentOpening ||
  openingSignatures ||
  intakeReplies ||
  (options.length === 1 && options[0] === "--witnessed-opening");
const scanPolicy = options[0] === "--scan-policy" ? item(options, 1) : undefined;
if (scanPolicy !== undefined)
  assert(options.length === 2 && ["none", "last-counts", "reissue"].includes(scanPolicy));
const matrix =
  options[0] === "--rule-combination" ? item(ruleCombinations, Number(options[1])) : undefined;
function readQuorumProfile(args: string[]) {
  const [w, c, refusal] = args;
  assert(
    (args.length === 2 || args.length === 3) && w && c && /^[123]$/.test(w) && /^[123]$/.test(c),
  );
  const witnesses = Number(w),
    canvass = Number(c);
  if (refusal !== undefined) {
    assert(["short-voting", "short-canvass", "short-count"].includes(refusal));
    assert((refusal === "short-voting" ? witnesses : canvass) >= 2);
  }
  return { witnesses, canvass, refusal };
}
const excludedGroup = matrix && options.length === 3 && options[2] === "--joined-review";
if (excludedGroup) assert.equal(options[1], "143");
const joined = excludedGroup || (matrix && options.length === 3 && options[2] === "--joined");
const matrixQuorum = joined
  ? readQuorumProfile(["2", excludedGroup ? "3" : "2"])
  : matrix && options[2] === "--quorums"
    ? readQuorumProfile(options.slice(3))
    : undefined;
function readGuardianProfile(args: string[]) {
  const [g, k, selected] = args;
  assert(
    args.length === 3 &&
      g &&
      k &&
      selected &&
      /^(?:[2-9]|1[0-5])$/.test(g) &&
      /^(?:[2-9]|1[0-5])$/.test(k),
  );
  const size = Number(g),
    threshold = Number(k);
  assert(threshold <= size);
  const indices =
    selected === "-"
      ? []
      : selected.split(",").map((word) => {
          assert(/^[1-9][0-9]?$/.test(word) && Number(word) <= size);
          return BigInt(word);
        });
  return { size, threshold, indices };
}
const matrixGuardians = joined
  ? readGuardianProfile(["3", "2", "1,3"])
  : matrix && options[2] === "--guardians"
    ? readGuardianProfile(options.slice(3))
    : undefined;
// The capacity campaign fixes rule profile 0 and varies only the signed
// capacities, actual registration count, contest width and selection limit.
function readCapacity(args: string[]) {
  const [widthArg, allowed, roll, mode] = args;
  assert(args.length === 4 && widthArg && allowed && roll && mode);
  assert([widthArg, allowed, roll].every((field) => /^[1-9][0-9]*$/.test(field)));
  const width = Number(widthArg);
  const limit = BigInt(allowed);
  const voters = Number(roll);
  assert(width <= 1024 && limit < 2n ** 64n && voters <= 64);
  assert(["exact", "max", "short-options", "short-columns", "short-roll"].includes(mode));
  const caps =
    mode === "max"
      ? [256n, 1024n, 2048n, 4294967295n, 0n]
      : [
          1n,
          BigInt(width - Number(mode === "short-options")),
          BigInt(width - Number(mode === "short-columns")),
          BigInt(voters - Number(mode === "short-roll")),
          0n,
        ];
  return { width, limit, voters, caps };
}
const voteForTwo = matrix && options.length === 3 && options[2] === "--vote-for-two";
const capacity = voteForTwo
  ? readCapacity(["3", "2", "1", "exact"])
  : matrix && options[2] === "--capacity"
    ? readCapacity(options.slice(3))
    : undefined;
if (capacity) assert.equal(options[1], voteForTwo ? "4" : "0");
const chapterEight = matrix && options[2] === "--chapter-eight";
if (chapterEight) assert(options[1] === "0" || options[1] === "24");
const rejectLatest = chapterEight && matrix.replacement === "last-counts";
const affidavit = matrix && options[2] === "--affidavit";
const registered = matrix && options[2] === "--registered";
if (registered)
  assert(
    matrix.kind === "candidate" &&
      matrix.acceptance === "reviewed" &&
      matrix.replacement === "none",
  );
const approvalPair = options[2] === "--approval-proof-pair";
if (approvalPair) assert(matrix && options[1] === "8" && matrix.variation === "approval");
const twoMarks =
  matrix && (approvalPair || options[2] === "--two-marks" || options[2] === "--wrong-mark-limit");
const blankColumn =
  matrix &&
  ["--blank-column", "--short-limit-proof", "--changed-limit-proof"].includes(options[2] ?? "");
if (matrix)
  assert(
    (capacity !== undefined ||
      matrixQuorum !== undefined ||
      matrixGuardians !== undefined ||
      options.length ===
        (twoMarks || blankColumn || affidavit || registered || chapterEight ? 3 : 2)) &&
      options[1] === String(ruleCombinations.indexOf(matrix)),
  );
const otherTallyKey = options[0] === "--scale-key";
const jointSecret = otherTallyKey ? 8n : 7n;
const thirdLock = options[0] === "--scale-v3";
const laterLock = options[0] === "--scale-v2" || thirdLock;
const disputes =
  options.length === 2 && options[0] === "--restored-amended-tally" && options[1] === "--disputes";
const restored = disputes || (options.length === 1 && options[0] === "--restored-amended-tally");
const mixed = restored || (options.length === 1 && options[0] === "--mixed-amended-tally");
const amendedTally = options.length === 1 && options[0] === "--amended-tally";
const privateCanvass = options.length === 1 && options[0] === "--private-canvass";
const amendedClose =
  privateCanvass || amendedTally || (options.length === 1 && options[0] === "--amended-close");
const cureDeadline =
  options.length === 2 && options[0] === "--practice-reissue" && options[1] === "--cure-deadline";
const practiceReissue =
  cureDeadline || (options.length === 1 && options[0] === "--practice-reissue");
const freshEmpty = options.length === 1 && options[0] === "--fresh-empty";
const freshRecording = freshEmpty || (options.length === 1 && options[0] === "--fresh-recording");
const recordingStages = options.length === 1 && options[0] === "--recording-stages";
const hoursExample = options.length === 2 && options[0] === "--schedule-example";
if (hoursExample)
  assert(
    ["extension", "shortening", "uncited", "wrong-signer", "install", "install-close"].includes(
      options[1] ?? "",
    ),
  );
const dropOption = options.length === 1 && options[0] === "--amended-drop-option";
const amendedAudit =
  dropOption ||
  hoursExample ||
  recordingStages ||
  freshRecording ||
  practiceReissue ||
  amendedClose ||
  (options.length === 1 && options[0] === "--amended-audit");
const cureAmendment =
  options.length === 2 &&
  options[0] === "--amendment-boundaries" &&
  options[1] === "--cure-deadline";
const amendmentBoundaries =
  cureAmendment || (options.length === 1 && options[0] === "--amendment-boundaries");
const chapterFourRefusals =
  options.length === 2 &&
  options[0] === "--definition-amend" &&
  options[1] === "--chapter-four-refusals";
const amendments =
  chapterFourRefusals ||
  amendmentBoundaries ||
  mixed ||
  amendedAudit ||
  (options.length === 1 && options[0] === "--definition-amend");
const trialProfile = options[0] === "--index-trial" ? item(options, 1) : undefined;
if (trialProfile)
  assert(options.length === 3 && ["last-counts", "extended", "reissue"].includes(trialProfile));
const guardedScale = options[0] === "--guarded-scale";
const countyAligned = options[0] === "--county-aligned";
const countyFiles = options[0] === "--county-files";
const countyPacket = countyFiles || countyAligned || options[0] === "--county-packet";
const countyHistory = countyPacket || options[0] === "--county-history";
const countyDirectory = countyHistory ? options[2] : undefined;
if (countyFiles)
  assert(
    options.length === 3 && countyDirectory && ["65", "48898"].includes(item(options, 1)),
    "expected --county-files 65|48898 DIR",
  );
else if (countyAligned)
  assert(
    options.length === 3 && countyDirectory && options[1] === "65",
    "expected --county-aligned 65 DIR",
  );
else if (countyPacket)
  assert(
    options.length === 3 && countyDirectory && ["2", "65"].includes(item(options, 1)),
    "expected --county-packet 2|65 DIR",
  );
else if (countyHistory)
  assert(
    (options.length === 2 && options[1] === "2") ||
      (options.length === 3 && countyDirectory && ["2", "65", "48898"].includes(item(options, 1))),
    "expected --county-history 2 or --county-history 2|65|48898 DIR",
  );
const scaledRun = options[0] === "--scale" || otherTallyKey || laterLock || guardedScale;
const refusalSections = options.length === 1 && options[0] === "--refusal-sections";
const openingQuorum = options.length === 1 && options[0] === "--opening-quorum";
const quorums = openingQuorum || (options.length === 1 && options[0] === "--witness-quorums");
const keyRoster = options[0] === "--count-key-roster";
const votingRoster = options[0] === "--voting-key-roster";
if (keyRoster || votingRoster)
  assert(options.length === 2 && (options[1] === "1" || options[1] === "2"));
const mixedUnits = options.length === 1 && options[0] === "--mixed-units";
const scale = countyDirectory
  ? Number(options[1])
  : timedIntake
    ? 3
    : mixedUnits
      ? 4
      : capacity
        ? capacity.voters
        : matrix || trialProfile || countyHistory
          ? 2
          : presetTally || refusalSections || quorums || keyRoster || votingRoster
            ? 1
            : scaledRun
              ? Number(options[1])
              : 0;
if (
  scaledRun &&
  !(
    (options.length === 2 || (!guardedScale && options.length === 3)) &&
    Number.isInteger(scale) &&
    scale >= 1 &&
    scale <= 64 &&
    options[1] === String(scale)
  )
)
  throw new Error("--scale requires an integer from 1 to 64 (SVT1 registration limit)");
const scheduledDistricts = options.length === 1 && options[0] === "--scheduled-districts";
const otherStyle =
  options.length === 2 && options[0] === "--handoff-districts" && options[1] === "--other-style";
const handoffDistricts =
  scheduledDistricts || (options.length === 1 && options[0] === "--handoff-districts");
const twoContest = handoffDistricts || (options.length === 1 && options[0] === "--two-contest");
const populated = options[0] === "--populated-count";
const manyCount = populated || options[0] === "--many-contest" ? Number(options[1]) : 0;
const witnessedPopulation = populated && options.length === 3 && options[2] === "--witnessed";
if (populated)
  assert(
    (options.length === 2 || witnessedPopulation) && (options[1] === "1" || options[1] === "8"),
  );
const disjoint = options.length === 1 && options[0] === "--rule-disjoint";
if (options[0] === "--many-contest")
  assert(
    options.length === 2 &&
      Number.isInteger(manyCount) &&
      manyCount >= 1 &&
      manyCount <= 256 &&
      String(manyCount) === options[1],
    "expected 1 through 256 contests",
  );
const externalKeys = twoContest || (manyCount > 0 && !populated);
const openDistricts = options[0] === "--open-districts" ? Number(options[1]) : undefined;
if (openDistricts !== undefined)
  assert(options.length === 2 && (options[1] === "1" || options[1] === "2"));
const groupMinimum = options[0] === "--group-minimum" ? BigInt(options[1] ?? -1) : undefined;
if (groupMinimum !== undefined) assert(options.length === 2 && [1n, 2n, 3n].includes(groupMinimum));
const districts =
  otherStyle ||
  disjoint ||
  openDistricts !== undefined ||
  groupMinimum !== undefined ||
  twoContest ||
  (options.length === 1 && options[0] === "--districts");
const tally = options.length === 1 && options[0] === "--tally";
const writeInCase = options[0] === "--open-unit-write-in" ? item(options, 1) : undefined;
if (writeInCase !== undefined)
  assert(
    options.length === 2 &&
      ["good", "omitted", "displaced", "mix-file", "mix-reports"].includes(writeInCase),
  );
const substitutedUnit = options.length === 1 && options[0] === "--open-unit-substituted";
const openEmpty = options.length === 1 && options[0] === "--open-empty";
const openExport = options.length === 1 && options[0] === "--open-export";
const openReportFaults = options.length === 1 && options[0] === "--open-unit-report-faults";
const openMixerFault = options.length === 1 && options[0] === "--open-unit-repeat-mixer";
const openUnit =
  openMixerFault ||
  openReportFaults ||
  writeInCase !== undefined ||
  openExport ||
  substitutedUnit ||
  (options.length === 1 && options[0] === "--open-unit");
const openPlaintext = options.length === 1 && options[0] === "--open-plaintext";
const witnessedShuffle =
  openUnit ||
  openPlaintext ||
  (options.length === 1 && options[0] === "--witnessed-shuffle-opening");
const mixOpening = witnessedShuffle || (options.length === 1 && options[0] === "--mix-opening");
const closed =
  externalKeys ||
  districts ||
  tally ||
  mixOpening ||
  (options.length === 1 && options[0] === "--closed");
const multi =
  privacyWorlds ||
  disputeBranches ||
  mixed ||
  amendedAudit ||
  closed ||
  (options.length === 1 && options[0] === "--multi");
assert(
  options.length === 0 ||
    wireHistory ||
    deviceInclusion ||
    openEmpty ||
    scanPolicy !== undefined ||
    guardianTransport ||
    platformBallot ||
    presetCase !== undefined ||
    populated ||
    revisionRivals ||
    witnessedOpening ||
    multi ||
    amendments ||
    scale > 0,
  "expected --preset-definition good|fixed|unbound, --preset-tally good|omitted|misordered|fixed, --guardian-transport, --privacy-worlds, --pending-branches, --dispute-branches, --revision-rivals, --guarded-revision-rivals, --displacement-cases, --witnessed-opening, --independent-opening, --opening-signatures, --wire-history, --intake-replies, --device-inclusion METHODS WINDOW FETCHES [RECEIVED], --multi, --closed, --private-canvass, --tally, --districts, --two-contest, --handoff-districts, --scheduled-districts, --many-contest N, --populated-count N, --definition-amend, --amendment-boundaries [--cure-deadline], --practice-reissue [--cure-deadline], --fresh-recording, --fresh-empty, --recording-stages, --amended-audit, --amended-close, --amended-tally, --mixed-amended-tally, --restored-amended-tally, --witness-quorums, --refusal-sections, --count-key-roster 1|2, --voting-key-roster 1|2, --guarded-scale N, --scan-policy none|last-counts|reissue, --scale, --scale-key, --scale-v2, --scale-v3 N [NEW_DIRECTORY], --opening-quorum or no flag",
);
const limits = { depth: 16, size: capacity ? 16 << 20 : 1 << 20 };
const bytes = (value: Value) => {
  const encoded = encode(limits, value);
  assert(encoded.ok);
  return encoded.bytes;
};
const preimage = (domain: string, fields: Value[]) =>
  Buffer.concat([Buffer.from("sv2/" + domain + "\0"), bytes(fields)]);
const digest = (domain: string, ...fields: Value[]) => sha256(preimage(domain, fields));
const scalar = (n: bigint) => Buffer.from(bigEndian(((n % Q) + Q) % Q, 32));
const residue = (n: bigint) => bigEndian(n, 512);
const point = (n: bigint) => residue(pow(G, n));
const rowType = "mldsa65-p384";
const recordType = "mldsa65-p384-slh192s";
const key = (record = false) => ({ ...makeKey(record), kind: record ? recordType : rowType });
const pair = () => ({ row: key(), record: key(true) });
const issuer = pair(),
  reviewer = pair(),
  witness = pair(),
  authority = pair();
const extraCanvass = matrixQuorum ? [pair(), pair()] : keyRoster ? [pair()] : [];
const canvassPanel = [authority, ...extraCanvass];
const east = pair(),
  west = pair(),
  intake = key(),
  voter = key(),
  replacement = key();
if (guardianApproval) {
  for (const [index, g] of [east, west].entries()) {
    g.record.pk = Buffer.from(item(options, index + 1), "base64");
    assert.equal(g.record.pk.length, 2097);
  }
}
const named = (k: typeof intake) => [k.kind, k.pk];
const keys = (x: typeof issuer) => [named(x.row), named(x.record)];
const openRoles = independentOpening
  ? await (async () => {
      const { openingHolder } = await import("./opening-holder.ts");
      return {
        east: await openingHolder("1"),
        west: await openingHolder("2"),
        canvass: await openingHolder("canvass"),
      };
    })()
  : undefined;
const openingKeys = (k: typeof issuer, holder?: { publicKey: Uint8Array }) =>
  holder ? [[rowType, holder.publicKey], named(k.record)] : keys(k);
// Public test polynomials. Their constants always sum to the key used by the
// independent ballot sealer. In the original two-guardian fixture they are 3 and 4.
const guardianCount = matrixGuardians?.size ?? 2;
const guardianThreshold = matrixGuardians?.threshold ?? 2;
const guardians = Array.from({ length: guardianCount }, (_, index) => {
  const name = ["east", "west", "north", "south"][index] ?? "group-" + (index + 1);
  const i = BigInt(index + 1);
  // In larger panels choose an even constant for each prior polynomial,
  // so the final constant restoring the odd joint secret is always nonzero.
  const prior = guardianCount === 2 ? 3n : guardianCount <= 4 ? 1n : 2n;
  const constant =
    index + 1 === guardianCount ? (Q + jointSecret - BigInt(index) * prior) % Q : prior;
  const coeff = Array.from({ length: guardianThreshold }, (_coefficient, j) =>
    j === 0 ? constant : i * BigInt(j),
  );
  const memberKeys = index === 0 ? east : index === 1 ? west : pair();
  return { i, name, keys: memberKeys, coeff };
});
function guardianShareAt(x: bigint): bigint {
  return (
    guardians.reduce((sum, g) => sum + g.coeff.reduceRight((value, a) => value * x + a, 0n), 0n) % Q
  );
}
assert.equal(guardianShareAt(0n), jointSecret);
const origin = "log.example/lock",
  witnessName = "witness.example/review";

const panel = [
  { name: witnessName, ...witness },
  ...(quorums || votingRoster || matrixQuorum
    ? [{ name: "witness.example/south", ...pair() }]
    : []),
  ...(quorums || matrixQuorum ? [{ name: "witness.example/west", ...pair() }] : []),
];

// Keep revision.txt's public contest and replace every authority. The
// multi-account election adds a reversed display order and a three-leaf roll.
const template = item(readFileSync("tests/fixtures/revision.txt", "utf8").split("\n"), 0);
const decoded = decode(limits, Buffer.from(template, "base64"));
const isArray = (v: Value): v is readonly Value[] => Array.isArray(v);
assert(decoded.ok && isArray(decoded.value) && decoded.value[2] === "test");
const definition: Value[] = [...decoded.value];
let presetRaw: Uint8Array | undefined;
if (presetCase !== undefined) {
  const baseline = arrayAt(definition, 11);
  assert.equal(baseline[0], "reissue");
  assert.deepEqual(baseline[10], [30n, 40n]);
  presetRaw = bytes(["town-rules", "Example town", baseline, ["retention"]]);
  const adopted = baseline.with(10, [50n, 60n]);
  definition[11] = (presetCase === "fixed" ? adopted.with(0, "last-counts") : adopted).with(
    12,
    presetCase === "unbound" ? [] : [sha256(presetRaw)],
  );
}
if (cureDeadline || cureAmendment) definition[11] = arrayAt(definition, 11).with(3, [30n]);
if (privateCanvass)
  definition[11] = arrayAt(definition, 11).with(1, [
    "provisional",
    "remote",
    "mail",
    "backup",
    "in-person",
  ]);
const ballotRp = "vote.example.test";
const ballotPolicy = () =>
  bytes(["sv2/ballot-rp", 1n, "webauthn-es256", ballotRp, "https://" + ballotRp]);
if (deviceReceived !== undefined) {
  const methods = item(options, 1);
  const time = BigInt(deviceReceived);
  definition[4] = arrayAt(definition, 4)
    .with(4, time - 5n)
    .with(5, time + 5n);
  const policy = arrayAt(definition, 11);
  const retention = deviceReceived === 15 ? item(policy, 10) : [time + 90000n, time + 180000n];
  definition[11] = policy
    .with(10, retention)
    .with(4, methods ? methods.split(",") : [])
    .with(5, [BigInt(item(options, 2)), BigInt(item(options, 3))]);
}
if (platformBallot) {
  definition[11] = arrayAt(definition, 11).with(8, ["voter-hybrid", "webauthn-es256"]);
  definition[12] = [["other", "urn:safevote:ballot-rp:v1:sha256:" + hex(sha256(ballotPolicy()))]];
}
if (scheduledDistricts || hoursExample || trialProfile || timedIntake) {
  // Sign the same window as the scheduled recorder tests before computing the election code.
  definition[4] = arrayAt(definition, 4).with(3, "unspecified").with(4, 100n).with(5, 200n);
  definition[11] = arrayAt(definition, 11).with(10, [300n, 400n]);
}
if (scale) {
  const policy = arrayAt(definition, 11);
  definition[11] = policy.with(11, arrayAt(policy, 11).with(3, BigInt(scale)));
}
if (trialProfile)
  definition[11] = arrayAt(definition, 11).with(
    0,
    trialProfile === "reissue" ? "reissue" : "last-counts",
  );
if (openUnit || openEmpty || countyHistory)
  definition[8] = [
    arrayAt(definition, 8, 0).with(12, "open").with(13, ["city-mix"]).with(14, ["tw-rows"]),
  ];
if (writeInCase || countyHistory) {
  const contest = arrayAt(definition, 8, 0);
  definition[8] = [contest.with(10, [[1n, "open", 2n]])];
  const policy = arrayAt(definition, 11);
  definition[11] = policy.with(7, ["open"]).with(11, arrayAt(policy, 11).with(2, 3n).with(4, 2n));
}
if (countyHistory) {
  const names = ["Kim", "Lee", "Pat"];
  const ids = names.map((name) => name.toLowerCase());
  const candidates = names.map((name, i) => {
    const id = item(ids, i);
    return [id, "candidate", [id], [], [["en", name]], []];
  });
  definition[7] = names.map((name, i) => [item(ids, i), [["en", name]], [], []]);
  definition[8] = [arrayAt(definition, 8, 0).with(1, "candidate").with(6, 1n).with(9, candidates)];
  definition[9] = [arrayAt(definition, 9, 0).with(4, [["city", ids]])];
  const policy = arrayAt(definition, 11);
  definition[11] = policy.with(11, arrayAt(policy, 11).with(1, 3n).with(2, 4n));
}
const scanRollSize = 32;
if (multi || scanPolicy) {
  const styles = item(definition, 9);
  const policy = item(definition, 11);
  assert(isArray(styles) && isArray(policy));
  definition[9] = openExport
    ? styles
    : [
        ...styles,
        ["east", [scanPolicy ? "annex" : "ward"], [], ["en"], [["city", ["yes", "no"]]], []],
      ];
  const caps = item(policy, 11);
  assert(isArray(caps) && caps[3] === 1n);
  definition[11] = policy.with(11, caps.with(3, scanPolicy ? BigInt(scanRollSize) : 3n));
}
if (matrix) {
  definition[11] = arrayAt(definition, 11)
    .with(0, matrix.replacement)
    .with(2, matrix.acceptance)
    .with(8, matrix.credentials);
  let contest = arrayAt(definition, 8, 0).with(4, matrix.variation);
  if (capacity) {
    const ids = Array.from({ length: capacity.width }, (_, j) => "choice-" + (j + 1));
    const choices = ids.map((id) => [id, "choice", [], [], [["en", id]], []]);
    contest = contest.with(5, capacity.limit).with(9, choices);
    const style = arrayAt(definition, 9, 0);
    definition[9] = [style.with(4, [["city", ids.toReversed()]])];
    definition[11] = arrayAt(definition, 11).with(11, capacity.caps);
  }
  if (approvalPair || options[2] === "--two-marks") contest = contest.with(5, 2n);
  if (matrix.kind === "candidate") {
    const candidates = arrayAt(contest, 9).map((option) => arrayAt(option));
    definition[7] = candidates.map((option) => [item(option, 0), item(option, 4), [], []]);
    contest = contest
      .with(1, "candidate")
      .with(6, 1n)
      .with(
        9,
        candidates.map((option) => option.with(1, "candidate").with(2, [item(option, 0)])),
      );
  }
  if (registered) {
    const title = [["en", "Lee Rivera"]];
    definition[7] = arrayAt(definition, 7).with(1, ["lee", title, [], []]);
    const filed = ["filed-lee", "write-in", ["lee"], [], title, []];
    contest = contest
      .with(9, arrayAt(contest, 9).with(1, filed))
      .with(10, [[0n, "registered", 0n]]);
    const style = arrayAt(definition, 9, 0);
    definition[9] = [style.with(4, [["city", ["filed-lee", "yes"]]])];
    definition[11] = arrayAt(definition, 11).with(7, ["registered"]);
  }
  if (blankColumn) {
    const blank = ["abstain", "blank", [], [], [["en", "Explicit blank"]], []];
    contest = contest.with(5, 2n).with(9, [...arrayAt(contest, 9), blank]);
    const style = arrayAt(definition, 9, 0);
    definition[9] = [style.with(4, [["city", ["no", "yes", "abstain"]]])];
    const policy = arrayAt(definition, 11);
    definition[11] = policy.with(11, arrayAt(policy, 11).with(1, 3n).with(2, 3n));
  }
  if (joined) {
    // West's additional measure loses its sole participant under reviewed acceptance.
    const original = arrayAt(definition, 8, 0);
    const library = original
      .with(0, "library")
      .with(2, [["en", "Library levy"]])
      .with(9, [arrayAt(original, 9, 0)]);
    definition[8] = [contest, library];
    definition[9] = ["west", "east"].map((id) => [
      id,
      ["ward"],
      [],
      ["en"],
      [["city", ["yes", "no"]], ...(id === "west" ? [["library", ["yes"]]] : [])],
      [],
    ]);
    definition[11] = arrayAt(definition, 11).with(11, [2n, 2n, 3n, 2n, 0n]);
  } else definition[8] = [contest];
}
if (wireHistory) definition[11] = arrayAt(definition, 11).with(0, "none");
if (scanPolicy) {
  definition[5] = [...arrayAt(definition, 5), ["annex", "district", [["en", "Annex"]], [], []]];
  definition[11] = arrayAt(definition, 11).with(0, scanPolicy);
}
// Recasting on the same credential is a signed election policy.
if (privacyWorlds) definition[11] = arrayAt(definition, 11).with(0, "last-counts");
if (mixed) {
  const city = arrayAt(definition, 8, 0);
  const library = city.with(0, "library").with(2, [["en", "Library levy"]]);
  definition[8] = [city, library];
  definition[9] = ["west", "east"].map((id) => [
    id,
    ["ward"],
    [],
    ["en"],
    [
      ["library", ["yes", "no"]],
      ["city", ["no", "yes"]],
    ],
    [],
  ]);
  definition[11] = arrayAt(definition, 11).with(11, [2n, 2n, 4n, 3n, 0n]);
}
if (districts) {
  // Deliberately nonlexical unit order. Only West sees the library measure,
  // displayed before city but encrypted second in definition order.
  const city = arrayAt(definition, 8, 0);
  const library = city.with(0, "library").with(2, [["en", "Library levy"]]);
  definition[5] = [...arrayAt(definition, 5), ["annex", "district", [["en", "Annex"]], [], []]];
  definition[8] = [city, library];
  definition[9] = [
    [
      "west",
      ["ward"],
      [],
      ["en"],
      [["library", ["yes", "no"]], ...(disjoint ? [] : [["city", ["no", "yes"]]])],
      [],
    ],
    ["east", ["annex"], [], ["en"], [["city", ["yes", "no"]]], []],
  ];
  definition[11] = arrayAt(definition, 11).with(11, [2n, 2n, 4n, 3n, 0n]);
}
if (openDistricts !== undefined) {
  definition[8] = arrayAt(definition, 8).map((c) =>
    arrayAt(c).with(12, "open").with(13, ["district-mix"]).with(14, ["tw-rows"]),
  );
  definition[11] = arrayAt(definition, 11).with(9, BigInt(openDistricts));
}
if (mixedUnits) {
  const measure = arrayAt(definition, 8, 0)
    .with(12, "open")
    .with(13, ["district-mix"])
    .with(14, ["tw-rows"]);
  definition[8] = [measure, measure.with(0, "library").with(2, [["en", "Library levy"]])];
  const mixedStyles: [string, string[]][] = [
    ["both", ["city", "library"]],
    ["city-only", ["city"]],
    ["library-only", ["library"]],
  ];
  definition[9] = mixedStyles.map(([style, included]) => [
    style,
    ["ward"],
    [],
    ["en"],
    included.map((id) => [id, ["yes", "no"]]),
    [],
  ]);
  definition[11] = arrayAt(definition, 11).with(9, 2n).with(11, [2n, 2n, 4n, 4n, 0n]);
}
if (groupMinimum !== undefined) definition[11] = arrayAt(definition, 11).with(9, groupMinimum);
if (manyCount) {
  const city = arrayAt(definition, 8, 0);
  const ids = Array.from({ length: manyCount }, (_, i) => `measure-${i + 1}`);
  definition[8] = ids.map((id, i) => city.with(0, id).with(2, [["en", `Measure ${i + 1}`]]));
  definition[9] = ["west", "east"].map((style) => [
    style,
    ["ward"],
    [],
    ["en"],
    ids.map((id) => [id, ["yes", "no"]]),
    [],
  ]);
  definition[11] = arrayAt(definition, 11).with(11, [
    BigInt(manyCount),
    2n,
    BigInt(manyCount * 2),
    3n,
    0n,
  ]);
}
// Bind the same ephemeral log keys used for all subsequent recording attempts.
const freshLog =
  freshRecording || disputeBranches || privacyWorlds
    ? freshCheckpoints(origin, witnessName)
    : undefined;
definition[10] = [
  keys(issuer),
  keys(reviewer),
  [origin, freshLog ? [rowType, freshLog.intakeKey] : named(intake)],
  [
    freshLog
      ? [[witnessName, [rowType, freshLog.witnessKey], named(witness.record)]]
      : panel.map((member) => [member.name, ...keys(member)]),
    matrixQuorum
      ? BigInt(matrixQuorum.witnesses)
      : votingRoster
        ? BigInt(item(options, 1))
        : quorums
          ? 2n
          : 1n,
  ],
  [
    extraCanvass.length ? canvassPanel.map(keys) : [openingKeys(authority, openRoles?.canvass)],
    matrixQuorum ? BigInt(matrixQuorum.canvass) : keyRoster ? BigInt(item(options, 1)) : 1n,
  ],
  [
    BigInt(guardianThreshold),
    guardians.map(({ i, name, keys: k }) => [
      i,
      ...openingKeys(k, i === 1n ? openRoles?.east : i === 2n ? openRoles?.west : undefined),
      name,
    ]),
  ],
];
// The caller supplies only public keys for the roles it controls.
// Bind them before computing the pin.
if (openingQuorum) {
  const publicKeys = readFileSync(0);
  assert.equal(publicKeys.length, 4 * 2049);
  const member = (i: number) => [rowType, publicKeys.subarray(i * 2049, (i + 1) * 2049)];
  const roles = [...arrayAt(definition, 10)];
  roles[2] = [origin, member(0)];
  roles[3] = [panel.map((w, i) => [w.name, member(i + 1), named(w.record)]), 2n];
  definition[10] = roles;
} else if (externalKeys || guardedRivals || guardedScale || trialProfile) {
  const publicKeys = readFileSync(0);
  assert.equal(publicKeys.length, 2 * 2049 + 2 * 2097);
  const roles = [...arrayAt(definition, 10)];
  roles[2] = [origin, [rowType, publicKeys.subarray(0, 2049)]];
  roles[3] = [
    [
      [
        witnessName,
        [rowType, publicKeys.subarray(2049, 4098)],
        [recordType, publicKeys.subarray(4098, 6195)],
      ],
    ],
    1n,
  ];
  roles[4] = [[[named(authority.row), [recordType, publicKeys.subarray(6195)]]], 1n];
  definition[10] = roles;
}
// The ceremony and all later signatures bind the last pre-lock version.
// Predecessor definitions travel outside the SVT1 as optional history (§4.8).
if (enrollmentPolicy) definition[12] = options.slice(1).map((marker) => ["other", marker]);
if (enrollmentTransition && options[1] !== "-") definition[12] = [["other", item(options, 1)]];
const previousDefinition = bytes(definition);
const corrected = arrayAt(definition, 8, 0).with(2, [["en", "Corrected measure"]]);
if (laterLock || amendmentBoundaries) {
  definition[3] = [2n, [sha256(previousDefinition)]];
  if (amendmentBoundaries) definition[4] = arrayAt(definition, 4).with(0, "locked-town");
  else definition[8] = [corrected];
}
const secondDefinition = thirdLock ? bytes(definition) : undefined;
if (secondDefinition) {
  definition[3] = [3n, [sha256(secondDefinition)]];
  definition[11] = arrayAt(definition, 11).with(10, [31n, 41n]);
}
const raw = laterLock || amendmentBoundaries ? bytes(definition) : previousDefinition;
const pin = sha256(raw);
const suite = Buffer.from(
  "78293530609732cecdf5c3e2af41b187ed3a7482fa40541eb860dffd1d20ad13",
  "hex",
);
const hd = digest("definition", suite, pin);
const oldKey = bytes(["voter-hybrid", voter.pk, []]),
  newKey = bytes([matrix?.credentials.at(-1) ?? "voter-hybrid", replacement.pk, []]);
const oldId = sha256(oldKey),
  newId = sha256(newKey);
// Only this private rehearsal keeps openings for its synthetic voter-file records.
const registrationOpenings = privateCanvass
  ? ["file-west-294", "file-quiet-801", "file-east-763"].map((person) => ({
      person,
      salt: randomBytes(32),
    }))
  : [];
function registration(n: bigint, style: string, id: Uint8Array) {
  const handle = scalar(n);
  const tag = ["public", handle];
  const unit = (districts || scanPolicy) && style === "east" ? "annex" : "ward";
  const opening = registrationOpenings[Number(n - 1234n)];
  const commitment = opening
    ? digest("reg-commit", opening.salt, opening.person)
    : digest("reg-commit", scalar(n), "test");
  const leaf = bytes([handle, id, style, unit, "voter", commitment]);
  return { handle, tag, style, leaf };
}
function additional(n: bigint, style: string, kind = "voter-hybrid") {
  const owner = key();
  const credential = bytes([kind, owner.pk, []]);
  const id = sha256(credential);
  return { ...registration(n, style, id), owner, credential, id };
}
const primary = registration(1234n, "west", oldId);
const { handle, leaf } = primary;
const extra = multi
  ? { quiet: additional(1235n, "west"), active: additional(1236n, openExport ? "west" : "east") }
  : undefined;
const scaled = Array.from({ length: scale }, (_, i) =>
  additional(
    1234n + BigInt(i),
    mixedUnits
      ? item(["both", "both", "city-only", "library-only"], i)
      : joined && i === 1
        ? "east"
        : "west",
    matrix?.credentials[i % matrix.credentials.length],
  ),
);
const scanRoll = scanPolicy
  ? [
      { ...primary, owner: voter, credential: oldKey, id: oldId },
      ...Array.from({ length: scanRollSize - 1 }, (_, i) =>
        additional(1235n + BigInt(i), i + 1 < scanRollSize / 2 ? "west" : "east"),
      ),
    ]
  : [];
const generatedRoll = scanPolicy ? scanRoll : scaled;
const leaves = generatedRoll.length
  ? generatedRoll.map((x) => x.leaf)
  : extra
    ? [leaf, extra.quiet.leaf, extra.active.leaf]
    : [leaf];
const size = BigInt(leaves.length);
const westCount = scanPolicy ? size / 2n : 2n;
const ranges =
  districts || scanPolicy
    ? [
        ["ward", 0n, westCount],
        ["annex", westCount, size - westCount],
      ]
    : [["ward", 0n, size]];
const head = bytes([size, treeHash(leaves), ranges, scalar(54n)]);
// Public wire positions are zero-based. Use a noninitial member for one
// signature and a nonconsecutive pair for two.
function quorumIndices(count: number): number[] {
  if (count === 1) return [2];
  if (count === 2) return [0, 2];
  assert.equal(count, 3);
  return [0, 1, 2];
}

function row(
  kind: string,
  statement: Value[],
  projection: Value[],
  signer: typeof intake | (typeof intake)[] | Uint8Array,
  scope = hd,
  version = 1n,
) {
  const msg = preimage("id", [scope, kind, version, statement]);
  const sign = (k: typeof intake) => k.sign(msg, Buffer.from("sv2/" + k.kind + "/" + kind)).sig;
  function indexed(signerKey: typeof intake) {
    const voting = kind === "close-row" && statement[0] === "voting";
    if (matrixQuorum) {
      const role = voting ? "voting" : kind === "count-row" ? "count" : "canvass";
      const threshold = voting ? matrixQuorum.witnesses : matrixQuorum.canvass;
      const members = voting ? panel : canvassPanel;
      const count = matrixQuorum.refusal === "short-" + role ? threshold - 1 : threshold;
      return quorumIndices(count).map((i) => [BigInt(i), sign(item(members, i).record)]);
    }
    const signatures = [[0n, sign(signerKey)]];
    if (voting && quorums) signatures.push([1n, sign(item(panel, 1).record)]);
    if (kind === "close-row" && statement[0] === "canvass" && keyRoster && options[1] === "2")
      signatures.push([1n, sign(item(canvassPanel, 1).record)]);
    return signatures;
  }
  const signatures =
    signer instanceof Uint8Array
      ? signer
      : Array.isArray(signer)
        ? signer.map(sign)
        : kind === "close-row" || kind === "count-row"
          ? indexed(signer)
          : kind === "decision" || kind === "ballots-row"
            ? [0n, sign(signer)]
            : sign(signer);
  const body = bytes([...statement, signatures]);
  const id = sha256(msg);
  return { body, id, entry: bytes([kind, version, 1n, id, sha256(body), projection]) };
}

// The two public contexts go to the independent test holders. Only public
// transport keys and wrapped packets come back to the signed-row generator.
async function guardianPackets(): Promise<Buffer[]> {
  const contexts = guardians.map(({ i }) =>
    Buffer.concat([Buffer.from("sv2/share\0"), bytes([hd, i, 3n - i])]),
  );
  await emitFields(contexts);
  const packets = readFileSync(0, "utf8")
    .trimEnd()
    .split("\n")
    .map((s) => Buffer.from(s, "base64"));
  assert.deepEqual(
    packets.map((x) => x.length),
    [1665, 1665, 1713, 1713, 1713],
  );
  return packets;
}
const transportPackets = guardianTransport ? await guardianPackets() : undefined;
async function ceremonyRow(
  kind: "ceremony-share" | "ceremony-commit",
  statement: Value[],
  projection: Value[],
  signer: typeof intake,
) {
  if (!openRoles) return row(kind, statement, projection, signer);
  const holder = statement[0] === 1n ? openRoles.east : openRoles.west;
  const signatures = await holder.ask({ kind, context: hd, statement });
  return row(kind, statement, projection, item(signatures, 0));
}
const commits = await Promise.all(
  guardians.map(({ i, keys: k, coeff }) => {
    const cs = coeff.map(point);
    const transport = transportPackets
      ? item(transportPackets, Number(i) - 1)
      : Buffer.alloc(1665, 160 + Number(i));
    const ws = coeff.map((_, j) => 40n + 10n * BigInt(j) + i);
    const c = fromBigEndian(digest("guardian", hd, i, cs, transport, ws.map(point))) % Q;
    const responses = coeff.map((a, j) => scalar(item(ws, j) - a * c));
    return ceremonyRow("ceremony-commit", [i, cs, transport, [scalar(c), responses]], [i], k.row);
  }),
);
const shares = await Promise.all(
  guardians.flatMap(({ i, keys: k }) =>
    guardians
      .filter(({ i: j }) => i !== j)
      .map(({ i: j }) => {
        const wrapped = transportPackets
          ? item(transportPackets, Number(i) + 1)
          : matrixGuardians
            ? Uint8Array.of(Number(i), Number(j))
            : Uint8Array.of(Number(i));
        return ceremonyRow("ceremony-share", [i, j, sha256(wrapped)], [i, j], k.row);
      }),
  ),
);
const ids = (rows: typeof commits) => rows.map((r) => r.id);
const record = digest("guardian-record", hd, ids(commits), ids(shares));
if (transportPackets) {
  const wrong = row(
    "ceremony-share",
    [1n, 2n, sha256(item(transportPackets, 4))],
    [1n, 2n],
    east.row,
  );
  const fields = [raw, pin, ...[...commits, ...shares, wrong].flatMap((r) => [r.entry, r.body])];
  if (guardianApproval)
    fields.push(record, digest("guardian-record", hd, ids(commits), ids([wrong, item(shares, 1)])));
  await emitFields(fields);
  process.exit(0);
}
const finals = guardians.map(({ i, keys: k }) =>
  row("ceremony-final", [i, record, point(guardianShareAt(i)), point(jointSecret)], [i], k.record),
);
const ceremony = [...commits, ...shares, ...finals];
const ch = digest("ceremony", hd, ids(commits), ids(shares), ids(finals));
const hk = digest(
  "keys",
  digest("roll", hd, sha256(head)),
  ch,
  point(jointSecret),
  guardians.map(({ i }) => point(guardianShareAt(i))),
);
const lock = row("lock", [pin, sha256(head), hk], [hk], [issuer.record, reviewer.record]);

if (openingQuorum) {
  const entries = [...ceremony, lock].map((r) => r.entry);
  const account = item(scaled, 0);
  await emitFields([
    pin,
    hk,
    raw,
    head,
    lock.body,
    checkpoint(entries),
    ...entries,
    ...ceremony.map((r) => r.body),
    account.leaf,
    account.credential,
  ]);
  process.exit(0);
}

if (externalKeys) {
  assert(extra);
  const entries = [...ceremony, lock].map((r) => r.entry);
  await emitFields([
    pin,
    hk,
    raw,
    head,
    lock.body,
    checkpoint(entries),
    ...entries,
    ...ceremony.map((r) => r.body),
    leaf,
    oldKey,
    extra.quiet.leaf,
    extra.quiet.credential,
    extra.active.leaf,
    extra.active.credential,
  ]);
  if (!handoffDistricts) process.exit(0);
}

// A complete roll and witnessed lock, then two readiness statements with
// a canvass report between them. The report covers the first ready guardian.
if (enrollmentTransition) {
  const next = bytes(definition.with(3, [2n, [pin]]).with(12, [["other", item(options, 2)]]));
  const id = sha256(next);
  const change = row(
    "definition-amend",
    [1n, pin, id, [], []],
    [1n, id],
    [issuer.record, reviewer.record],
    hk,
  );
  const entries = [...ceremony, lock, change].map((r) => Buffer.from(r.entry));
  await emitFields([
    pin,
    hk,
    frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(note(entries)),
        prior: [],
        entries,
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: [[Buffer.from(change.body), Buffer.from(next)]],
      },
      leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
      replacements: [],
      ballots: [],
    }),
  ]);
  process.exit(0);
}
if (openRoles) {
  const { independentOpeningChecks } = await import("./independent-opening.ts");
  const base = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const output = options[1];
  try {
    await independentOpeningChecks(
      pin,
      hk,
      openRoles,
      base,
      (entries) =>
        frameAdmissions({
          rules: {
            locked: Buffer.from(raw),
            head: Buffer.from(head),
            lock: Buffer.from(lock.body),
            note: Buffer.from(note(entries)),
            prior: [],
            entries,
            ceremony: ceremony.map((r) => Buffer.from(r.body)),
            changes: [],
          },
          leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
          replacements: [],
          ballots: [],
        }),
      output === undefined
        ? undefined
        : (packet, reviewed) => {
            writeFileSync(output, packet, { flag: "wx", mode: 0o600 });
            console.log(JSON.stringify({ pin: hex(pin), code: hex(hk), ...reviewed }));
          },
    );
  } finally {
    for (const holder of Object.values(openRoles)) holder.close();
  }
  process.exit(0);
}
if (intakeReplies || (presetRaw && !presetTally)) {
  const entries = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const history = frameDefinition({
    locked: Buffer.from(raw),
    head: Buffer.from(head),
    lock: Buffer.from(lock.body),
    note: Buffer.from(note(entries)),
    entries,
    ceremony: ceremony.map((r) => Buffer.from(r.body)),
    prior: [],
    changes: [],
  });
  if (presetRaw) {
    await emitFields([pin, hk, presetRaw, history]);
    process.exit(0);
  }
  const { signedIntakeReplies } = await import("./intake-reply-fixture.ts");
  const subject = sha256(Buffer.from("intake reply test subject"));
  await emitFields([
    pin,
    hk,
    subject,
    history,
    ...signedIntakeReplies(hk, hd, subject, intake, reviewer.row),
  ]);
  process.exit(0);
}
function zeroReport(prior: Uint8Array[]) {
  const reportSize = BigInt(prior.length);
  const statement = [reportSize, treeHash(prior)];
  const input = preimage("id", [hk, "zero-report", 1n, statement]);
  const sig = authority.row.sign(input, Buffer.from("sv2/mldsa65-p384/zero-report")).sig;
  const body = bytes([...statement, [[0n, sig]]]);
  const report = bytes(["zero-report", 1n, 0n, sha256(input), sha256(body), [reportSize]]);
  return { entry: report, body };
}

if (witnessedOpening) {
  const { readinessVectors } = await import("./readiness-vectors.ts");
  const [first, firstBody, second, secondBody] = readinessVectors(
    hk,
    [east.row, west.row],
    (i) => jointSecret + 3n * i,
  );
  assert(first && firstBody && second && secondBody);
  const locked = [...ceremony, lock].map((r) => r.entry);
  const prior = [...locked, first];
  const { entry: report, body } = zeroReport(prior);
  const entries = [...prior, report, second];
  const fields = [
    raw,
    pin,
    hk,
    head,
    leaf,
    oldKey,
    note(entries),
    lock.body,
    ...entries,
    ...ceremony.map((r) => r.body),
    firstBody,
    body,
    secondBody,
    note(locked),
    note(prior),
  ];
  if (openingSignatures) {
    const { verifySignatureControls } = await import("./opening-signatures.ts");
    verifySignatureControls(
      fields.map((v) => Buffer.from(v)),
      hd,
      { row: reviewer.row, record: authority.record },
      note,
    );
  } else await emitFields(fields);
  process.exit(0);
}

// The third part either belongs to the other voter or opens a fork at
// the primary voter's second revision. Lean uses one public seed per ballot.
const ballotHash = (account: typeof primary, id: Uint8Array, revision: bigint, state = hk) =>
  hex(digest("ballot", state, account.tag, id, revision, account.style));
const hashes = [ballotHash(primary, oldId, 1n), ballotHash(primary, newId, 2n)];
if (extra) hashes.push(ballotHash(extra.active, extra.active.id, 1n));
function sealParts(args: string[]) {
  return execFileSync("lake", ["env", "lean", "--run", "tests/ViewParts.lean", ...args], {
    encoding: "utf8",
    maxBuffer: capacity ? 32 << 20 : 1 << 20,
  })
    .trim()
    .split("\n")
    .map((s) => Buffer.from(s, "hex"));
}
const scaledCasts = countyFiles ? [] : scaled.map((account) => ({ account, revision: 1n }));
if (matrix && matrix.replacement !== "none") {
  const second = item(scaled, 1);
  scaledCasts.push({
    account:
      matrix.replacement === "reissue"
        ? { ...second, id: newId, credential: newKey, owner: replacement }
        : second,
    revision: 2n,
  });
}
function scalePartFlag() {
  if (countyHistory) return "--county-history";
  if (mixedUnits) return "--mixed-units";
  if (joined) return "--joined";
  if (blankColumn) return "--blank-column";
  if (twoMarks) return "--two-marks";
  return otherTallyKey ? "--scale-key" : "--scale";
}
const parts =
  deviceInclusion || wireHistory
    ? sealParts(["--scale", item(hashes, 0), ...(voteForOne ? [item(hashes, 0)] : [])])
    : countyDirectory ||
        openEmpty ||
        platformBallot ||
        amendments ||
        privacyWorlds ||
        scanPolicy ||
        trialProfile
      ? []
      : populated
        ? sealParts(["--populated-count", String(manyCount), item(hashes, 0)])
        : sealParts(
            scale
              ? [
                  ...(voteForTwo
                    ? ["--vote-for-two"]
                    : capacity
                      ? ["--capacity", String(capacity.width), String(capacity.limit)]
                      : [scalePartFlag()]),
                  ...scaledCasts.map(({ account, revision }) =>
                    ballotHash(account, account.id, revision),
                  ),
                ]
              : [
                  ...(writeInCase ? ["--open-write-in"] : districts ? ["--districts"] : []),
                  ...hashes,
                ],
          );
const libraryPart = joined ? parts.pop() : undefined;
if (joined) assert(libraryPart);
if (blankColumn) {
  const decodedPart = decode(limits, item(parts, 0));
  assert(decodedPart.ok);
  const part = arrayAt(decodedPart.value);
  const proof = arrayAt(part, 3, 0);
  assert.equal(proof.length, 3);
  if (options[2] === "--short-limit-proof")
    parts[0] = Buffer.from(bytes(part.with(3, [proof.slice(0, 2)])));
  if (options[2] === "--changed-limit-proof") {
    const branch = arrayAt(proof, 0);
    const challenge = item(branch, 0);
    assert(challenge instanceof Uint8Array);
    const changedBranch = branch.with(0, scalar(fromBigEndian(challenge) + 1n));
    parts[0] = Buffer.from(bytes(part.with(3, [proof.with(0, changedBranch)])));
  }
}
if (
  !countyDirectory &&
  !openEmpty &&
  !platformBallot &&
  !amendments &&
  !privacyWorlds &&
  !scanPolicy &&
  !trialProfile
)
  assert.equal(
    parts.length,
    voteForOne
      ? 2
      : deviceInclusion || wireHistory
        ? 1
        : populated
          ? manyCount
          : mixedUnits
            ? 6
            : scaledCasts.length || (districts ? 5 : 3),
  );
const header = (
  id: Uint8Array,
  revision: bigint,
  refs: Value[],
  owner: typeof voter,
  account: typeof primary,
  state: bigint,
) => {
  return row(
    "ballot-header",
    [account.tag, id, state, revision, account.style, refs],
    [account.handle, id, state, revision],
    owner,
    hk,
  );
};
const ballot = (
  id: Uint8Array,
  revision: bigint,
  part: Uint8Array,
  owner: typeof voter,
  account = primary,
  state = 0n,
) => {
  const refs = [["city", sha256(part)]];
  if (libraryPart && account === scaled[0]) refs.push(["library", sha256(libraryPart)]);
  if (districts && account === primary)
    refs.push(["library", sha256(item(parts, revision === 1n ? 3 : 4))]);
  return header(id, revision, refs, owner, account, state);
};
function checkpoint(entries: Uint8Array[]) {
  return printCheckpoint({ origin, size: entries.length, root: treeHash(entries), extensions: [] });
}
function note(entries: Uint8Array[]) {
  const text = checkpoint(entries);
  if (guardedRivals) return text;
  return cosignCheckpoint(text, entries.length);
}
function cosignCheckpoint(text: Uint8Array<ArrayBuffer>, treeSize: number) {
  const noteWitnesses = matrixQuorum
    ? quorumIndices(matrixQuorum.witnesses).map((i) => item(panel, i))
    : panel.slice(0, 2);
  const time = timedIntake
    ? item([98, 99, 150, 200, 201], treeSize - ceremony.length)
    : (deviceReceived ?? 1800000000 + treeSize);
  return printNote({
    text,
    lines: [
      makeComposite(text, time, origin, intake.sign).line,
      ...noteWitnesses.map(
        (w, i) =>
          makeComposite(
            text,
            timedIntake ||
              deviceReceived !== undefined ||
              (hoursExample && (options[1] === "install" || options[1] === "install-close"))
              ? time
              : time + i + 1,
            w.name,
            w.row.sign,
          ).line,
      ),
    ],
  });
}
function decodeStatement(statement: Buffer) {
  const result = decode(limits, statement);
  assert(result.ok && isArray(result.value));
  assert(statement.equals(bytes(result.value)));
  return [...result.value];
}
function signClose(kind: "voting" | "canvass", statement: Buffer) {
  const fields = decodeStatement(statement);
  assert.equal(fields[0], kind);
  return row(
    "close-row",
    fields,
    fields.slice(0, 3),
    kind === "voting" ? witness.record : authority.record,
    hk,
  );
}
function signCountFields(fields: Value[]) {
  return row("count-row", fields, fields.slice(0, 2), authority.record, hk);
}
function arrayAt(root: Value, ...path: number[]) {
  let value = root;
  for (const index of path) {
    assert(isArray(value));
    value = item(value, index);
  }
  assert(isArray(value));
  return value;
}

// Independent known answers for this test election only. The public
// fixture uses K = g^7, so each expected mark can be checked directly.
// Keep definition order even though the two styles rotate the display.
function columns(part: Uint8Array, marks: bigint[], contestId = "city") {
  const decodedPart = decode(limits, part);
  assert(decodedPart.ok);
  const contest = arrayAt(decodedPart.value);
  assert.equal(contest[0], contestId);
  const ciphertexts = arrayAt(contest, 1);
  assert.equal(ciphertexts.length, marks.length);
  return ciphertexts.map((cipher, i) => {
    const coords = arrayAt(cipher);
    assert.equal(coords.length, 2);
    const [alpha, beta] = coords.map((field) => {
      assert(field instanceof Uint8Array && field.length === 512);
      return fromBigEndian(field);
    });
    assert(alpha && beta);
    assert.equal(beta, (alpha ** jointSecret * G ** item(marks, i)) % P);
    return { alpha, beta };
  });
}

function products(
  westPart: Uint8Array,
  eastPart: Uint8Array,
  westMarks = [0n, 1n],
  eastMarks = [1n, 0n],
) {
  const westVote = columns(westPart, westMarks);
  const eastVote = columns(eastPart, eastMarks);
  return westVote.flatMap((w, i) => {
    const e = item(eastVote, i);
    const alpha = (w.alpha * e.alpha) % P;
    const beta = (w.beta * e.beta) % P;
    assert.equal(
      beta,
      (alpha ** jointSecret * pow(G, item(westMarks, i) + item(eastMarks, i))) % P,
    );
    return [residue(alpha), residue(beta)];
  });
}

// §10.1 public test secrets only. Use the independent BigInt products
// and the requested guardian shares from the ceremony above.
function sharesFor(
  aggregate: Uint8Array[],
  root: Uint8Array,
  nonceBase: bigint,
  contest = "city",
  group = 0n,
) {
  assert(aggregate.length % 2 === 0);
  const width = aggregate.length / 2;
  return (matrixGuardians?.indices ?? [1n, 2n]).map((i) => {
    const share = guardianShareAt(i);
    const factors = Array.from({ length: width }, (_, j) => {
      const A = item(aggregate, 2 * j);
      const B = item(aggregate, 2 * j + 1);
      const base = fromBigEndian(A);
      const factor = pow(base, share);
      const nonce = nonceBase + BigInt(width) * i + BigInt(j);
      const c =
        fromBigEndian(
          digest(
            "share",
            hk,
            root,
            ["sum", contest, group, BigInt(j)],
            i,
            point(share),
            [A, B],
            residue(factor),
            [point(nonce), residue(pow(base, nonce))],
          ),
        ) % Q;
      const v = scalar(nonce - c * share);
      assert.equal((pow(G, fromBigEndian(v)) * pow(pow(G, share), c)) % P, pow(G, nonce));
      assert.equal((pow(base, fromBigEndian(v)) * pow(factor, c)) % P, pow(base, nonce));
      return [residue(factor), [scalar(c), v]] as const;
    });
    return [i, factors] as const;
  });
}

const fingerprints = (stream: Uint8Array[]) => {
  const hash = createHash("shake256", { outputLength: 48 });
  hash.update("sv2/fingerprint\0");
  for (const block of stream) hash.update(block);
  return [["shake256-48", hash.digest()]];
};
type Signed = ReturnType<typeof row>;
const wardGroup = (members: Value[], totals = [0n, 1n], n = 1n) => [
  [[["ward", "voter"]], n, totals, members],
];
const pairBytes = (r: Signed) => [r.entry, r.body];
function close(
  kind: "voting" | "canvass",
  entries: Uint8Array[],
  additionalHashes: Value[],
  signer = kind === "voting" ? witness.record : authority.record,
  root = treeHash(entries),
) {
  const projection = [kind, BigInt(entries.length), root];
  return row("close-row", [...projection, additionalHashes], projection, signer, hk);
}

function decision(
  target: Uint8Array,
  tracker: Uint8Array[],
  status: string,
  reason: string,
  signer = authority.row,
) {
  const projection = [target, tracker, status];
  return row("decision", [...projection, reason], projection, signer, hk);
}

const reissue = (previous = oldId, target = handle, next = newId, effect = "void-earlier") =>
  row(
    "roll-amend",
    [target, previous, next, effect, "lost"],
    [target, next, effect],
    [issuer.row, reviewer.row],
    hk,
  );

function asBase64(b: Uint8Array): string {
  return Buffer.from(b).toString("base64");
}
async function emitFields(fields: Uint8Array[]) {
  // A CLI test reads this election from a pipe. Drain it before exiting.
  const text = fields.map(asBase64).join("\n") + "\n";
  await new Promise<void>((resolve, reject) => {
    process.stdout.write(text, (err) => (err ? reject(err) : resolve()));
  });
}

// Public fields for the three signed WIRE-04 history pairs. Each alternate
// receives its own checkpoint over the submitted log.
if (wireHistory) {
  const { readinessRow } = await import("./readiness-vectors.ts");
  const locked = [...ceremony, lock].map((r) => r.entry);
  const part = item(parts, 0);
  const vote = ballot(oldId, 1n, part, voter);
  const afterVote = [...locked, vote.entry];
  if (voteForOne) {
    // Seal opposite marks under the same ballot binding with separate Lean test seeds.
    const { proofSubmissions } = await import("./wire-proofs.ts");
    const { frame } = await import("../remote/format2/recording.ts");
    const history = frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        prior: [],
        changes: [],
        entries: locked.map((entry) => Buffer.from(entry)),
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        note: Buffer.from(note(locked)),
      },
      leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
      replacements: [],
      ballots: [],
    });
    const submit = (signed: typeof vote, body: Buffer) =>
      Buffer.concat([
        Buffer.from("SVB1"),
        frame(signed.entry),
        frame(signed.body),
        frame(oldKey),
        Buffer.of(0, 0, 0, 1),
        frame(body),
      ]);
    const no = item(parts, 1);
    const output = await proofSubmissions(
      { definition: hex(pin), election: hex(hk) },
      history,
      submit(vote, part),
      submit(ballot(oldId, 1n, no, voter), no),
      async (message) => voter.sign(message, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig,
    );
    await new Promise<void>((resolve, reject) =>
      process.stdout.write(output, (err) => (err ? reject(err) : resolve())),
    );
    process.exit(0);
  }
  if (unknownHandle) {
    // Keep the enrolled key, style, revision and marks. Reseal for the absent
    // handle so the header and contest proof both cover its actual binding.
    const outsider = registration(1235n, primary.style, oldId);
    const outsiderPart = item(sealParts(["--scale", ballotHash(outsider, oldId, 1n)]), 0);
    const other = ballot(oldId, 1n, outsiderPart, voter, outsider);
    await emitFields([
      pin,
      hk,
      raw,
      head,
      leaf,
      oldKey,
      lock.body,
      ...locked,
      ...ceremony.map((r) => r.body),
      note(locked),
      vote.entry,
      vote.body,
      part,
      note(afterVote),
      other.entry,
      other.body,
      outsiderPart,
      note([...locked, other.entry]),
    ]);
    process.exit(0);
  }
  const ready = (secret: bigint) => {
    const [entry, body] = readinessRow(hk, 1n, secret, 31n, east.row);
    return { entry, body };
  };
  const branch = (prior: Uint8Array[], r: { entry: Uint8Array; body: Uint8Array }) => [
    r.entry,
    r.body,
    note([...prior, r.entry]),
  ];
  await emitFields([
    pin,
    hk,
    raw,
    head,
    leaf,
    oldKey,
    newKey,
    lock.body,
    ...locked,
    ...ceremony.map((r) => r.body),
    vote.entry,
    vote.body,
    part,
    ...branch(locked, ready(guardianShareAt(1n))),
    ...branch(locked, ready(guardianShareAt(2n))),
    ...branch(afterVote, zeroReport(locked)),
    ...branch(afterVote, zeroReport(afterVote)),
    ...branch(afterVote, reissue(oldId, handle, newId, "keep-earlier")),
    ...branch(afterVote, reissue(oldId, handle, newId, "void-earlier")),
  ]);
  process.exit(0);
}

if (platformBallot) {
  const input = createInterface({ input: process.stdin });
  const lines = input[Symbol.asyncIterator]();
  async function line() {
    const next = await lines.next();
    assert(!next.done, "missing public browser response");
    return next.value;
  }
  const pk = Buffer.from(await line(), "base64");
  assert.equal(pk.length, 65);
  assert.equal(pk[0], 4);
  const credential = Buffer.from(bytes(["webauthn-es256", pk, [sha256(Buffer.from(ballotRp))]]));
  const platformId = sha256(credential);
  const policy = ballotPolicy(),
    approved = sha256(policy),
    nonce = randomBytes(32);
  const opening = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const changeFields = [handle, oldId, platformId, "keep-earlier", "device-change"];
  const changeInput = preimage("id", [hk, "roll-amend", 1n, changeFields]);
  const signChange = () =>
    row(
      "roll-amend",
      changeFields,
      [handle, platformId, "keep-earlier"],
      [issuer.row, reviewer.row],
      hk,
    );
  const part = item(sealParts(["--scale", ballotHash(primary, platformId, 1n)]), 0);
  // The tracker covers the header statement including the sealed part, independently of the assertion.
  const statement = [primary.tag, platformId, 0n, 1n, primary.style, [["city", sha256(part)]]];
  const tracker = digest("id", hk, "ballot-header", 1n, statement);
  const challenge = digest(
    "webauthn-enrollment",
    1n,
    pin,
    hk,
    approved,
    BigInt(opening.length),
    treeHash(opening),
    handle,
    oldId,
    platformId,
    nonce,
  );
  const snapshot = (change?: Signed, cast?: Signed) => {
    const entries = [
      ...opening,
      ...(change ? [Buffer.from(change.entry)] : []),
      ...(cast ? [Buffer.from(cast.entry)] : []),
    ];
    return frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        prior: [],
        entries,
        note: Buffer.from(note(entries)),
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: [],
      },
      leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
      replacements: change ? [[opening.length, Buffer.from(change.body), credential]] : [],
      ballots: cast ? [[Buffer.from(cast.body), credential, [part]]] : [],
    });
  };
  const history = snapshot();
  const handshake = {
    pin,
    code: hk,
    history,
    policy,
    approved,
    handle,
    nonce,
    credential,
    challenge,
    tracker,
  };
  const hello = Object.fromEntries(Object.entries(handshake).map(([k, b]) => [k, asBase64(b)]));
  if (platformService) {
    Object.assign(hello, {
      oldId: asBase64(oldId),
      newId: asBase64(platformId),
      statement: asBase64(changeInput),
      title: textOf(item(arrayAt(definition, 4, 1, 0), 1)),
      question: textOf(item(arrayAt(definition, 8, 0, 2, 0), 1)),
    });
  }
  console.log(JSON.stringify(hello));
  const cast = (a: Buffer) => row("ballot-header", statement, [handle, platformId, 0n, 1n], a, hk);
  const ballots = (answer: Record<string, unknown>) => {
    const assertion = (field: string) => Buffer.from(textOf(answer[field]), "base64");
    const good = cast(assertion("ballot")),
      bad = cast(assertion("wrong"));
    assert.deepEqual(good.id, tracker);
    assert.deepEqual(bad.id, tracker);
    assert.notDeepEqual(bad.entry, good.entry);
    return { good, bad, assertion };
  };
  if (platformService) {
    const { frame } = await import("../remote/format2/recording.ts");
    const submission = (r: Signed) =>
      asBase64(
        Buffer.concat([
          Buffer.from("SVB1"),
          frame(r.entry),
          frame(r.body),
          frame(credential),
          Buffer.of(0, 0, 0, 1),
          frame(part),
        ]),
      );
    let approvedChange: Signed | undefined;
    for await (const requestLine of lines) {
      const request = fieldsOf(parse(requestLine));
      const op = textOf(request["op"]);
      if (op === "ballots") {
        assert(approvedChange, "device change required before signing ballots");
        const { good, bad } = ballots(request);
        console.log(JSON.stringify({ good: submission(good), bad: submission(bad) }));
        continue;
      }
      const data = Buffer.from(textOf(request["input"]), "base64");
      if (op === "hybrid") {
        // The browser supplies the city part digest. All other bytes of
        // this original voter's revision-one statement are fixed here.
        const partDigest = data.subarray(-32);
        const expected = preimage("id", [
          hk,
          "ballot-header",
          1n,
          [primary.tag, oldId, 0n, 1n, primary.style, [["city", partDigest]]],
        ]);
        if (approvedChange || partDigest.length !== 32 || !data.equals(expected)) {
          console.log(JSON.stringify({ error: "invalid-hybrid-statement" }));
        } else {
          const signature = voter.sign(data, Buffer.from("sv2/mldsa65-p384/ballot-header")).sig;
          console.log(JSON.stringify({ signature: asBase64(signature) }));
        }
      } else if (op === "amend") {
        assert(data.equals(changeInput), "unreviewed amendment statement");
        approvedChange ??= signChange();
        console.log(JSON.stringify({ body: asBase64(approvedChange.body) }));
      } else if (op === "witness") {
        const cp = readCheckpoint(data);
        assert.equal(cp.origin, origin);
        assert.deepEqual(cp.extensions, []);
        console.log(JSON.stringify({ note: asBase64(cosignCheckpoint(data, cp.size)) }));
      } else {
        assert(op === "voting" || op === "canvass" || op === "count");
        const signed =
          op === "count" ? signCountFields(decodeStatement(data)) : signClose(op, data);
        console.log(JSON.stringify({ entry: asBase64(signed.entry), body: asBase64(signed.body) }));
      }
    }
    input.close();
    process.exit(0);
  }
  const { good, bad, assertion } = ballots(fieldsOf(parse(await line())));
  input.close();
  const change = signChange();
  const entries = [...opening, change.entry, good.entry];
  const stream = [
    ...ceremony.flatMap(pairBytes),
    ...pairBytes(lock),
    raw,
    head,
    leaf,
    oldKey,
    ...pairBytes(change),
    credential,
    ...pairBytes(good),
    part,
  ];
  const voting = close("voting", entries, fingerprints(stream));
  entries.push(voting.entry);
  stream.push(...pairBytes(voting));
  const root = treeHash(entries);
  const canvass = close("canvass", entries, fingerprints(stream));
  entries.push(canvass.entry);
  stream.push(...pairBytes(canvass));
  const marks = [1n, 0n];
  const aggregate = columns(part, marks).flatMap(({ alpha, beta }) => [
    residue(alpha),
    residue(beta),
  ]);
  const groups = [[[["ward", "voter"]], 1n, marks, sharesFor(aggregate, root, 100n)]];
  const count = row(
    "count-row",
    ["city", "sum", groups, fingerprints(stream)],
    ["city", "sum"],
    authority.record,
    hk,
  );
  const finalPacket = frameTally({
    definition: raw,
    canvass: note(entries),
    lock: lock.body,
    head,
    checkpoint: note([...entries, count.entry]),
    entries,
    ceremony: ceremony.map((r) => r.body),
    roll: [[leaf, oldKey]],
    changes: [[opening.length, change.body, credential]],
    ballots: [[good.body, credential, [part]]],
    bodies: [voting.body, canvass.body],
    counts: [[count.entry, count.body]],
  });
  await emitFields([
    pin,
    hk,
    history,
    policy,
    approved,
    handle,
    nonce,
    credential,
    assertion("enrollment"),
    change.body,
    snapshot(change),
    tracker,
    snapshot(change, good),
    snapshot(change, bad),
    finalPacket,
  ]);
  process.exit(0);
}

if (openEmpty) {
  assert.equal(leaves.length, 1);
  const throughLock = [...ceremony, lock];
  const entries = throughLock.map((r) => r.entry);
  const stream = [...throughLock.flatMap(pairBytes), raw, head, leaf, oldKey];
  const closingBodies: Uint8Array[] = [];
  for (const phase of ["voting", "canvass"] as const) {
    const end = close(phase, entries, fingerprints(stream));
    entries.push(end.entry);
    stream.push(...pairBytes(end));
    closingBodies.push(end.body);
  }
  const witnessed = note(entries);
  const closedPacket = frameTally({
    definition: raw,
    canvass: witnessed,
    checkpoint: witnessed,
    lock: lock.body,
    head,
    entries,
    ceremony: ceremony.map((r) => r.body),
    roll: [[leaf, oldKey]],
    changes: [],
    ballots: [],
    bodies: closingBodies,
    counts: [],
  });
  const sum = row(
    "count-row",
    ["city", "sum", [], fingerprints(stream)],
    ["city", "sum"],
    authority.record,
    hk,
  );
  const prints = fingerprints([...stream, ...pairBytes(sum)]);
  const openCount = (totals: bigint[]) =>
    row(
      "count-row",
      ["city", "open", totals, [], [], prints],
      ["city", "open"],
      authority.record,
      hk,
    );
  const good = openCount([0n, 0n]),
    bad = openCount([1n, 0n]);
  const recordNote = (count: Signed) => note([...entries, sum.entry, count.entry]);
  await emitFields([
    pin,
    hk,
    closedPacket,
    ...pairBytes(sum),
    ...pairBytes(good),
    recordNote(good),
    ...pairBytes(bad),
    recordNote(bad),
  ]);
  process.exit(0);
}

if (trialProfile) {
  const { frame } = await import("../remote/format2/recording.ts");
  const rootDir = item(options, 2);
  const owner = item(scaled, 0),
    spare = item(scaled, 1);
  const last = trialProfile === "reissue" ? 125 : trialProfile === "extended" ? 248 : 249;
  const rotations = trialProfile === "reissue";
  const rotateKey = () => {
    const signer = key(),
      credential = bytes(["voter-hybrid", signer.pk, []]);
    return { ...owner, owner: signer, credential, id: sha256(credential) };
  };
  const owners = Array.from({ length: last }, (_, i) => (i > 0 && rotations ? rotateKey() : owner));
  const extension = (closesAt: bigint) => {
    const next = bytes(
      definition.with(3, [2n, [pin]]).with(4, arrayAt(definition, 4).with(5, closesAt)),
    );
    const hash = sha256(next);
    const signed = row(
      "definition-amend",
      [1n, pin, hash, [], [["official-act", "Rehearsal notice 12", []]]],
      [1n, hash],
      [issuer.record, reviewer.record],
      hk,
    );
    return { next, signed };
  };
  const change = trialProfile === "extended" ? extension(220n) : undefined;
  const updated = change ? digest("state", hk, change.signed.id) : hk;
  const plan = owners.map((a, i) => ({
    a,
    rev: BigInt(i + 1),
    amended: !!change && i === last - 1,
  }));
  plan.push({
    a: rotations ? spare : owner,
    rev: rotations ? 1n : BigInt(last + 1),
    amended: !!change,
  });
  if (trialProfile === "last-counts")
    plan.push({ a: owner, rev: BigInt(last - 1), amended: false });
  const contexts = plan.map((p) => ballotHash(p.a, p.a.id, p.rev, p.amended ? updated : hk));
  const sealed: Buffer[] = [];
  for (let i = 0; i < contexts.length; i += 32)
    sealed.push(...sealParts(["--scale", ...contexts.slice(i, i + 32)]));
  const signed = plan.map((p, i) => {
    const part = item(sealed, i);
    const signedBallot = ballot(p.a.id, p.rev, part, p.a.owner, p.a, p.amended ? 1n : 0n);
    const submission = Buffer.concat([
      Buffer.from("SVB1"),
      frame(signedBallot.entry),
      frame(signedBallot.body),
      frame(p.a.credential),
      Buffer.from([0, 0, 0, 1]),
      frame(part),
    ]);
    return {
      signedBallot,
      submission,
      evidence: [Buffer.from(signedBallot.body), Buffer.from(p.a.credential), [part]] as [
        Buffer,
        Buffer,
        Buffer[],
      ],
    };
  });
  const entries = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const replacements: [number, Buffer, Buffer][] = [];
  const ballots: [Buffer, Buffer, Buffer[]][] = [];
  const definitionChanges: [Buffer, Buffer][] = [];
  const files = new Map<string, Uint8Array>([
    ["pin.bin", pin],
    ["code.bin", hk],
    ["locked.bin", raw],
  ]);
  function snapshot(name: string) {
    const text = Buffer.from(checkpoint(entries));
    files.set(name + ".checkpoint", text);
    files.set(
      name + ".sva1",
      frameAdmissions({
        rules: {
          locked: Buffer.from(raw),
          head: Buffer.from(head),
          lock: Buffer.from(lock.body),
          note: text,
          prior: [],
          entries,
          ceremony: ceremony.map((r) => Buffer.from(r.body)),
          changes: definitionChanges,
        },
        leaves: scaled.map((a) => [Buffer.from(a.leaf), Buffer.from(a.credential)]),
        replacements,
        ballots,
      }),
    );
  }
  function addBallot(i: number) {
    const cast = item(signed, i);
    entries.push(Buffer.from(cast.signedBallot.entry));
    ballots.push(cast.evidence);
  }
  function addRotation(previous: typeof owner.id, next: typeof owner) {
    const rotation = reissue(previous, owner.handle, next.id);
    replacements.push([entries.length, Buffer.from(rotation.body), Buffer.from(next.credential)]);
    entries.push(Buffer.from(rotation.entry));
  }
  // Rows 1–254 are identical on both branches. Row 255 follows the
  // profile's actual election policy, including a genuine competing row.
  const prefixBallots = trialProfile === "last-counts" ? last - 2 : last - 1;
  for (let i = 0; i < prefixBallots; i++) {
    if (i > 0 && rotations) addRotation(item(owners, i - 1).id, item(owners, i));
    addBallot(i);
  }
  assert.equal(entries.length, 254);
  snapshot("prior");
  if (change) {
    const alternative = extension(230n);
    for (const [name, e] of [
      ["divergent", alternative],
      ["history", change],
    ] as const) {
      entries.push(Buffer.from(e.signed.entry));
      definitionChanges.push([Buffer.from(e.signed.body), Buffer.from(e.next)]);
      snapshot(name);
      entries.pop();
      definitionChanges.pop();
    }
    files.set("amendment.bin", change.signed.body);
    files.set("amendment-entry.bin", change.signed.entry);
    files.set("successor.bin", change.next);
  } else if (rotations) {
    const previous = item(owners, last - 2).id;
    for (const [name, a] of [
      ["divergent", rotateKey()],
      ["history", item(owners, last - 1)],
    ] as const) {
      addRotation(previous, a);
      snapshot(name);
      entries.pop();
      replacements.pop();
    }
  } else {
    for (const [name, i] of [
      ["divergent", last + 1],
      ["history", last - 2],
    ] as const) {
      addBallot(i);
      snapshot(name);
      entries.pop();
      ballots.pop();
    }
  }
  const final = item(signed, last - 1);
  files.set("submission.svb1", final.submission);
  files.set("overflow.svb1", item(signed, last).submission);
  files.set("tracker.bin", final.signedBallot.id);
  mkdirSync(rootDir);
  for (const [name, data] of files)
    writeFileSync(join(rootDir, name), data, { flag: "wx", mode: 0o600 });
  process.exit(0);
}
if (scanPolicy) {
  // Four voters from each unit cast in alternating log order. The remaining
  // registrations cover both units in the index, including the last leaf.
  const first = item(scanRoll, 0);
  const voters = [0, 16, 1, 17, 2, 18, 3, 19].map((i) => item(scanRoll, i));
  const casts = voters.map((account) => ({ account, revision: 1n }));
  if (scanPolicy !== "none")
    casts.push({
      account:
        scanPolicy === "reissue"
          ? { ...first, id: newId, credential: newKey, owner: replacement }
          : first,
      revision: 2n,
    });
  const sealed = sealParts([
    "--scale",
    ...casts.map(({ account, revision }) => ballotHash(account, account.id, revision)),
  ]);
  assert.equal(sealed.length, casts.length);
  const entries = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const ballots: [Buffer, Buffer, Buffer[]][] = [];
  const replacements: [number, Buffer, Buffer][] = [];
  for (const [i, { account, revision }] of casts.entries()) {
    const part = item(sealed, i);
    const vote = ballot(account.id, revision, part, account.owner, account);
    entries.push(Buffer.from(vote.entry));
    ballots.push([Buffer.from(vote.body), Buffer.from(account.credential), [part]]);
    if (i === 3 && scanPolicy !== "last-counts") {
      const change = reissue(
        oldId,
        handle,
        newId,
        scanPolicy === "none" ? "keep-earlier" : "void-earlier",
      );
      replacements.push([entries.length, Buffer.from(change.body), Buffer.from(newKey)]);
      entries.push(Buffer.from(change.entry));
    }
  }
  const packet = frameAdmissions({
    rules: {
      locked: Buffer.from(raw),
      head: Buffer.from(head),
      lock: Buffer.from(lock.body),
      note: Buffer.from(note(entries)),
      entries,
      ceremony: ceremony.map((r) => Buffer.from(r.body)),
      prior: [],
      changes: [],
    },
    leaves: scanRoll.map((r) => [Buffer.from(r.leaf), Buffer.from(r.credential)]),
    replacements,
    ballots,
  });
  await emitFields([pin, hk, packet]);
  process.exit(0);
}

function closeUnamended(
  casts: { row: Signed; key: Uint8Array; parts: Uint8Array[] }[],
  roll: [Uint8Array, Uint8Array][],
  withFingerprints: boolean,
) {
  const entries = [...ceremony, lock, ...casts.map((c) => c.row)].map((r) => r.entry);
  const stream = [
    ...ceremony.flatMap(pairBytes),
    ...pairBytes(lock),
    raw,
    head,
    ...roll.flat(),
    ...casts.flatMap((c) => [...pairBytes(c.row), ...c.parts]),
  ];
  const prints = () => (withFingerprints ? fingerprints(stream) : []);
  const voting = close("voting", entries, prints());
  entries.push(voting.entry);
  stream.push(...pairBytes(voting));
  const root = treeHash(entries);
  const canvass = close("canvass", entries, prints());
  entries.push(canvass.entry);
  stream.push(...pairBytes(canvass));
  const signed = note(entries);
  const evidence = {
    definition: raw,
    canvass: signed,
    lock: lock.body,
    head,
    entries,
    ceremony: ceremony.map((r) => r.body),
    roll,
    changes: [],
    ballots: casts.map((c): [Uint8Array, Uint8Array, Uint8Array[]] => [c.row.body, c.key, c.parts]),
    bodies: [voting.body, canvass.body],
  };
  return { evidence, entries, stream, root, signed };
}

if (timedIntake) {
  const { frame } = await import("../remote/format2/recording.ts");
  const { serveTimedElection } = await import("./timed-election.ts");
  const casts = scaled.map((account, i) => {
    const part = item(parts, i);
    const signed = ballot(account.id, 1n, part, account.owner, account);
    const keyBytes = Buffer.from(account.credential);
    return {
      row: signed,
      key: keyBytes,
      parts: [part],
      packet: Buffer.concat([
        Buffer.from("SVB1"),
        frame(signed.entry),
        frame(signed.body),
        frame(keyBytes),
        Buffer.from([0, 0, 0, 1]),
        frame(part),
      ]),
    };
  });
  const before = ceremony.map((r) => r.entry);
  const roll = scaled.map((a): [Buffer, Buffer] => [
    Buffer.from(a.leaf),
    Buffer.from(a.credential),
  ]);
  const early = item(casts, 0),
    accepted = item(casts, 1),
    late = item(casts, 2);
  const closeResult = closeUnamended([accepted], roll, true);
  const rules = (entries: Uint8Array[], signedNote = note(entries)): DefinitionView => ({
    locked: Buffer.from(raw),
    head: Buffer.from(head),
    lock: Buffer.from(lock.body),
    entries: entries.map((e) => Buffer.from(e)),
    note: Buffer.from(signedNote),
    prior: [],
    ceremony: ceremony.map((r) => Buffer.from(r.body)),
    changes: [],
  });
  const start = {
    rules: rules([...before, lock.entry]),
    leaves: roll,
    replacements: [],
    ballots: [],
  };
  const after = {
    ...start,
    rules: rules([...before, lock.entry, accepted.row.entry]),
    ballots: [
      [Buffer.from(accepted.row.body), accepted.key, accepted.parts] as [Buffer, Buffer, Buffer[]],
    ],
  };
  const end = { ...after, rules: rules(closeResult.entries, closeResult.signed) };
  await serveTimedElection(
    {
      pin,
      code: hk,
      prelockNote: note(before),
      definition: frameDefinition(start.rules),
      locked: frameAdmissions(start),
      admitted: frameAdmissions(after),
      closed: frameAmendedCanvass(
        end,
        closeResult.evidence.bodies.map((b) => Buffer.from(b)),
      ),
      early: early.packet,
      accepted: accepted.packet,
      late: late.packet,
    },
    [hex(early.row.id), hex(late.row.id)],
    (subject, code, time) =>
      row("refusal", [subject, code, "window", [], time], [], intake, hk).body,
  );
  process.exit(0);
}

if (mixedUnits) {
  const { mixedUnitsPacket } = await import("./open-districts-fixture.ts");
  const marks = [
    [1n, 0n],
    [0n, 1n],
    [0n, 1n],
    [1n, 0n],
    [1n, 0n],
    [0n, 1n],
  ];
  const contestIds = ["city", "library", "city", "library", "city", "library"];
  const cells = parts.map((p, i) =>
    columns(p, item(marks, i), item(contestIds, i)).map(
      ({ alpha, beta }): readonly [bigint, bigint] => [alpha, beta],
    ),
  );
  const positions = [[0, 1], [2, 3], [4], [5]];
  const casts = scaled.map((v, i) => {
    const indices = item(positions, i);
    const attached = indices.map((j) => item(parts, j));
    return {
      row: header(
        v.id,
        1n,
        indices.map((j) => [item(contestIds, j), sha256(item(parts, j))]),
        v.owner,
        v,
        0n,
      ),
      key: v.credential,
      parts: attached,
    };
  });
  const roll = scaled.map((v): [Uint8Array, Uint8Array] => [v.leaf, v.credential]);
  const { evidence, entries, stream, root, signed } = closeUnamended(casts, roll, true);
  const closedPacket = frameTally({ ...evidence, checkpoint: signed, counts: [] });
  const signedStream = [...stream];
  const sums = ["city", "library"].map((id, i) => {
    const selected = cells.filter((_, j) => item(contestIds, j) === id);
    const aggregate = [0, 1].flatMap((col) =>
      [0, 1].map((coord) =>
        residue(selected.reduce((x, r) => (x * item(item(r, col), coord)) % P, 1n)),
      ),
    );
    const proofs = sharesFor(aggregate, root, BigInt(800 + 100 * i), id);
    const totals = i === 0 ? [2n, 1n] : [1n, 2n];
    const groups = [[[["ward", "voter"]], 3n, totals, proofs]];
    const count = row(
      "count-row",
      [id, "sum", groups, fingerprints(signedStream)],
      [id, "sum"],
      authority.record,
      hk,
    );
    signedStream.push(...pairBytes(count));
    return count;
  });
  const ballots = [
    { tracker: item(casts, 0).row.id, city: item(cells, 0), library: item(cells, 1) },
    { tracker: item(casts, 1).row.id, city: item(cells, 2), library: item(cells, 3) },
    { tracker: item(casts, 2).row.id, city: item(cells, 4) },
    { tracker: item(casts, 3).row.id, library: item(cells, 5) },
  ];
  const packet = await mixedUnitsPacket(
    {
      code: hk,
      root,
      signers: guardians.map((g) => g.keys.row),
      polynomial: guardianShareAt,
      entries,
      stream,
      sums,
      report: (kind, statement, projection) =>
        row(
          kind,
          statement,
          projection,
          kind === "ballots-row" ? authority.row : authority.record,
          hk,
        ),
      hash: digest,
      bytes,
      fingerprints,
      note,
    },
    closedPacket,
    ballots,
  );
  await emitFields([pin, hk, packet]);
  process.exit(0);
}

if (populated || disjoint) {
  const measures = arrayAt(definition, 8).map((c, i) => {
    const id = item(arrayAt(c), 0);
    assert(typeof id === "string");
    const part = item(parts, disjoint ? (id === "city" ? 2 : 3) : i);
    const marks = i % 2 === 0 ? [1n, 0n] : [0n, 1n];
    return { id, part, marks, unit: disjoint && id === "city" ? "annex" : "ward" };
  });
  const westMeasures = disjoint ? measures.filter((c) => c.id === "library") : measures;
  const refs = (cs: typeof measures) => cs.map((c) => [c.id, sha256(c.part)]);
  const cast = header(oldId, 1n, refs(westMeasures), voter, primary, 0n);
  const casts = [{ row: cast, key: oldKey, parts: westMeasures.map((c) => c.part) }];
  const roll: [Uint8Array, Uint8Array][] = [[leaf, oldKey]];
  if (disjoint) {
    assert(extra);
    const { quiet, active } = extra;
    const eastMeasures = measures.filter((c) => c.id === "city");
    casts.push({
      row: header(active.id, 1n, refs(eastMeasures), active.owner, active, 0n),
      key: active.credential,
      parts: eastMeasures.map((c) => c.part),
    });
    roll.push([quiet.leaf, quiet.credential], [active.leaf, active.credential]);
  }
  const { evidence, entries, stream, root, signed } = closeUnamended(
    casts,
    roll,
    witnessedPopulation || disjoint,
  );
  const prints = () => (witnessedPopulation || disjoint ? fingerprints(stream) : []);
  const answers: Value[] = [];
  const counts = measures.map(({ id, part, marks, unit }, i) => {
    const aggregate = columns(part, marks, id).flatMap(({ alpha, beta }) => [
      residue(alpha),
      residue(beta),
    ]);
    const openings = sharesFor(aggregate, root, BigInt(100 + i * 10), id);
    answers.push([id, [openings]]);
    const groups = [[[[unit, "voter"]], 1n, marks, openings]];
    const count = row(
      "count-row",
      [id, "sum", groups, prints()],
      [id, "sum"],
      authority.record,
      hk,
    );
    stream.push(...pairBytes(count));
    return count;
  });
  const finalEntries = [...entries, ...counts.map((r) => r.entry)];
  if (disjoint || witnessedPopulation) {
    const packet = frameTally({
      ...evidence,
      checkpoint: note(finalEntries),
      counts: counts.map((r) => [r.entry, r.body]),
    });
    await emitFields([pin, hk, packet]);
    process.exit(0);
  }
  await emitFields([
    pin,
    hk,
    frameTally({ ...evidence, checkpoint: signed, counts: [] }),
    checkpoint(finalEntries),
    bytes(answers),
    ...counts.flatMap(pairBytes),
  ]);
  process.exit(0);
}

// Both practices start with a signed three-person roll and no votes.
if (practiceReissue || freshLog) {
  assert(extra);
  const { quiet, active } = extra;
  const prefix = [...ceremony, lock].map((r) => Buffer.from(r.entry));
  const packet = async (change?: ReturnType<typeof reissue>) => {
    const entries = change ? [...prefix, Buffer.from(change.entry)] : prefix;
    const signed = freshLog
      ? await freshLog.witness(Buffer.from(checkpoint(entries)))
      : note(entries);
    return frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(signed),
        prior: [],
        entries,
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: [],
      },
      leaves: [
        [Buffer.from(leaf), Buffer.from(oldKey)],
        [Buffer.from(quiet.leaf), Buffer.from(quiet.credential)],
        [Buffer.from(active.leaf), Buffer.from(active.credential)],
      ],
      replacements: change ? [[prefix.length, Buffer.from(change.body), Buffer.from(newKey)]] : [],
      ballots: [],
    });
  };
  if (freshLog) {
    const pins = { definition: hex(pin), election: hex(hk) };
    const evidence = await packet();
    const branchOperators: Operators = {
      voting: (message) => signClose("voting", message),
      canvass: (message) => signClose("canvass", message),
      count: (message) => signCountFields(decodeStatement(message)),
      witness: freshLog.witness,
    };
    if (privacyWorlds) {
      const { buildPrivacyWorlds } = await import("./privacy-worlds.ts");
      // Both enrolled voters use West's style and their original credential.
      // ViewParts --scale seals alternating Yes and No in definition order.
      const voters = [
        { account: primary, owner: voter, credential: oldKey, id: oldId },
        { account: quiet, owner: quiet.owner, credential: quiet.credential, id: quiet.id },
      ];
      const sealed = sealParts([
        "--scale",
        ...voters.flatMap(({ account, id }) => [1n, 2n].map((rev) => ballotHash(account, id, rev))),
      ]);
      const prepared = voters.map(({ account, owner, id, credential }, i) => {
        function cast(revision: 1 | 2) {
          const part = item(sealed, 2 * i + revision - 1);
          const signed = ballot(id, BigInt(revision), part, owner, account);
          return { entry: signed.entry, body: signed.body, id: signed.id, part, credential };
        }
        return { handle: account.handle, first: cast(1), second: cast(2) };
      });
      await emitFields(
        await buildPrivacyWorlds(
          pins,
          evidence,
          branchOperators,
          item(prepared, 0),
          item(prepared, 1),
          async (ordinary, ballots) => {
            // Keep the exact verified voting close. Both handles withdraw in the
            // same order after voting closes, before the authorities close canvass.
            const { tallyLog } = await import("./results-export-fixture.ts");
            const prior = tallyLog(ordinary);
            const entries = prior.entries.slice(0, -2); // omit the ordinary canvass and count
            const rulings = prepared.map((v) =>
              decision(v.handle, [], "not-counted", "reason.withdrawn"),
            );
            entries.push(...rulings.map((r) => Buffer.from(r.entry)));
            const canvass = close("canvass", entries, []);
            entries.push(Buffer.from(canvass.entry));
            const signed = await freshLog.witness(Buffer.from(checkpoint(entries)));
            return frameTally({
              definition: raw,
              canvass: signed,
              checkpoint: signed,
              lock: lock.body,
              head,
              entries,
              ceremony: ceremony.map((r) => r.body),
              roll: [
                [leaf, oldKey],
                [quiet.leaf, quiet.credential],
                [active.leaf, active.credential],
              ],
              changes: [],
              ballots: ballots.map((b) => [b.body, b.credential, [b.part]]),
              bodies: [item(prior.lifecycleBodies, 0), ...rulings.map((r) => r.body), canvass.body],
              counts: [],
            });
          },
        ),
      );
      process.exit(0);
    }
    if (disputeBranches) {
      const { buildDisputeBranches } = await import("./dispute-branches.ts");
      const first = () => ballot(oldId, 1n, item(parts, 0), voter);
      const other = () => ballot(active.id, 1n, item(parts, 2), active.owner, active);
      const original = first();
      const competitor = other();
      const branches = await buildDisputeBranches(
        pins,
        evidence,
        branchOperators,
        { original, renewed: first(), credential: oldKey, part: item(parts, 0) },
        {
          original: competitor,
          renewed: other(),
          credential: active.credential,
          part: item(parts, 2),
        },
        pendingBranches,
      );
      if (pendingBranches) {
        // Seal an alternative first revision for the original device and
        // a first revision for its successor. Each uses its own public seed.
        const more = sealParts(["--scale", ballotHash(primary, newId, 1n), item(hashes, 0)]);
        const nextPart = item(more, 0);
        const rivalPart = item(more, 1);
        const rival = ballot(oldId, 1n, rivalPart, voter);
        assert.notDeepEqual(rival.id, original.id);
        const { buildResolutionBranches } = await import("./pending-fixture.ts");
        branches.push(
          ...(await buildResolutionBranches(
            await freshHistory(pins, evidence),
            async (entries) =>
              Buffer.from(await freshLog.witness(Buffer.from(checkpoint(entries)))),
            {
              original: { ...original, credential: oldKey, part: item(parts, 0) },
              other: { ...competitor, credential: active.credential, part: item(parts, 2) },
              rival: { ...rival, credential: oldKey, part: rivalPart },
              successor: {
                ...ballot(newId, 1n, nextPart, replacement),
                credential: newKey,
                part: nextPart,
              },
              change: { ...reissue(), credential: newKey },
              unrelated: { ...reissue(active.id, active.handle), credential: newKey },
              restore: { ...reissue(newId, handle, oldId), credential: oldKey },
            },
          )),
        );
      }
      await emitFields(branches);
      process.exit(0);
    }
    const finish = async (history: Buffer) => {
      const voting = signClose("voting", await prepareVotingClose(pins, history));
      const canvass = signClose("canvass", await prepareCanvassClose(pins, history, voting));
      const closeText = await proposeClose(pins, history, voting, canvass);
      const closeNote = await freshLog.witness(closeText);
      const closedPacket = await checkClose(pins, history, voting, canvass, closeNote);
      const { statement, counted, canvassRoot, checkShares } = prepareCount(pins, closedPacket);
      const fields = decodeStatement(statement);
      assert.deepEqual(fields.slice(0, 2), ["city", "sum"]);
      const groups = arrayAt(fields, 2);
      // Send just the guardian responses back through the public path.
      checkShares(bytes([[item(fields, 0), groups.map((g) => arrayAt(g, 3))]]));
      const count = signCountFields(fields);
      const countText = await proposeCount(pins, closedPacket, [count]);
      const countNote = await freshLog.witness(countText);
      const finalPacket = await checkCount(pins, closedPacket, countNote, [count]);

      if (freshEmpty) {
        // Both notes have correct keys, but each belongs to a different log.
        await assert.rejects(
          checkClose(pins, history, voting, canvass, countNote),
          /log\.checkpoint/,
        );
        await assert.rejects(checkCount(pins, closedPacket, closeNote, [count]), /log\.checkpoint/);
        await assert.rejects(
          prepareVotingClose({ ...pins, definition: "" }, history),
          /invalid-pin/,
        );
        const limit = /limits\.exceeded/;
        const oversized = Buffer.alloc(16 * 1024 * 1024 + 1);
        await assert.rejects(prepareVotingClose(pins, oversized), limit);
        await assert.rejects(
          prepareCanvassClose(pins, history, { ...voting, entry: oversized.subarray(0, 65536) }),
          limit,
        );
        await assert.rejects(
          proposeClose(pins, history, voting, { ...canvass, body: oversized.subarray(0, 1048577) }),
          limit,
        );
        await assert.rejects(
          checkCount(pins, closedPacket, oversized.subarray(0, 1048577), [count]),
          limit,
        );
        await assert.rejects(proposeCount(pins, closedPacket, []), limit);
        await assert.rejects(
          proposeCount(
            pins,
            closedPacket,
            Array.from({ length: 257 }, () => count),
          ),
          limit,
        );
        // The entry and body fit separately. Their frames together exceed
        // the aggregate allowance by exactly one byte.
        const body = oversized.subarray(0, 16 * 1024 * 1024 - count.entry.length - 7);
        await assert.rejects(
          proposeCount(pins, closedPacket, [{ entry: count.entry, body }]),
          limit,
        );
      }

      // Independent fixture framing is an oracle only. Both returned packets
      // above are the actual byte arrays returned by the Lean commands.
      const {
        rules,
        leaves: roll,
        replacements: changes,
        ballots,
      } = await freshHistory(pins, history);
      const entries = [...rules.entries, voting.entry, canvass.entry];
      assert(closeText.equals(checkpoint(entries)));
      assert(countText.equals(checkpoint([...entries, count.entry])));
      const base = {
        definition: rules.locked,
        head: rules.head,
        lock: rules.lock,
        canvass: closeNote,
        checkpoint: closeNote,
        entries,
        ceremony: rules.ceremony,
        roll,
        changes,
        ballots,
        bodies: [voting.body, canvass.body],
        counts: [],
      };
      const valid = {
        ...base,
        checkpoint: countNote,
        counts: [[count.entry, count.body] as [Uint8Array, Uint8Array]],
      };
      assert(closedPacket.equals(frameTally(base)));
      assert(finalPacket.equals(frameTally(valid)));
      return { closedPacket, finalPacket, base, valid, counted, canvassRoot, fields, groups };
    };
    if (freshEmpty) {
      const { finalPacket } = await finish(evidence);
      checkEmptyTally(pins, finalPacket);
      console.log(
        "Fresh zero-turnout election: Lean verified both signed closes and the witnessed empty count.",
      );
      process.exit(0);
    }
    const { runFreshRecording } = await import("./record-fresh.ts");
    const change = reissue();
    await runFreshRecording({
      pin: Buffer.from(pin),
      code: Buffer.from(hk),
      evidence,
      primary: freshVoter(handle, oldKey, voter),
      second: freshVoter(active.handle, active.credential, active.owner),
      reissue: Buffer.from(change.body),
      replacement: freshVoter(handle, newKey, replacement),
      witness: freshLog.witness,
      async tally(history) {
        const { closedPacket, finalPacket, base, valid, counted, canvassRoot, fields, groups } =
          await finish(history);
        const { entries, changes, ballots } = base;
        const [position, body, credential] = item(changes, 0);
        assert.equal(position, 9);
        assert(body.equals(change.body) && credential.equals(newKey));
        const [first, eastVote, last] = [item(ballots, 0), item(ballots, 1), item(ballots, 2)];
        assert(
          first[1].equals(oldKey) &&
            eastVote[1].equals(active.credential) &&
            last[1].equals(newKey),
        );

        // Only malformed evidence bypasses the operator's refusal. Give a
        // wrong in-range total real signatures and its own witnessed root.
        const group = arrayAt(groups, 0);
        const totals = arrayAt(group, 2);
        // Swapping tied totals leaves the signed assertion unchanged. Use
        // another feasible pair even if both counted ballots were blank.
        const altered =
          totals[0] === totals[1] ? [totals[0] === 0n ? 1n : 2n, 0n] : totals.toReversed();
        const wrong = signCountFields(fields.with(2, groups.with(0, group.with(2, altered))));
        await assert.rejects(proposeCount(pins, closedPacket, [wrong]), /tally\.combine/);
        const wrongNote = await freshLog.witness(
          Buffer.from(checkpoint([...entries, wrong.entry])),
        );
        const swapped = entries.with(7, item(entries, 8)).with(8, item(entries, 7));
        return {
          closed: closedPacket,
          counted,
          canvassRoot,
          packet: finalPacket,
          wrongTotal: frameTally({
            ...base,
            checkpoint: wrongNote,
            counts: [[wrong.entry, wrong.body]],
          }),
          substituted: frameTally({ ...valid, entries: swapped }),
          substitutedClosed: frameTally({ ...base, entries: swapped }),
          withCounts: frameTally({ ...base, counts: valid.counts }),
          changedNote: frameTally({ ...base, checkpoint: valid.checkpoint }),
        };
      },
    });
  } else {
    await emitFields([pin, hk, handle, oldKey, newKey, await packet(), await packet(reissue())]);
  }
  process.exit(0);
}

// Signed post-lock changes (§§4.9–4.10). Keep the original code for row
// signatures. Only the ballot proofs follow the chain of state digests.
if (amendments) {
  const amend = (
    number: bigint,
    previous: Uint8Array,
    next: Uint8Array,
    effect: "count" | "void" | null,
    evidence: Value[],
    signers = [issuer.record, reviewer.record],
    version = 1n,
  ) => {
    const nextDigest = sha256(next);
    return row(
      "definition-amend",
      [number, previous, nextDigest, effect === null ? [] : [["city", effect]], evidence],
      [number, nextDigest],
      signers,
      hk,
      version,
    );
  };
  if (amendmentBoundaries) {
    // Build each order from scratch: both signed closes cover their actual
    // predecessors, and the intake and witness cover the entire resulting log.
    const next = definition.with(3, [3n, [pin]]);
    const policy = arrayAt(next, 11);
    const retention = bytes(next.with(11, policy.with(10, [31n, 41n])));
    const immutable = bytes(next.with(4, arrayAt(next, 4).with(0, "town")));
    const evidence = [["official-act", "Test retention extension", []]];
    function rulesView(
      entries: Uint8Array[],
      successor: Uint8Array,
      attachment: Uint8Array | null,
    ): DefinitionView {
      return {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(note(entries)),
        prior: [Buffer.from(previousDefinition)],
        entries: entries.map((v) => Buffer.from(v)),
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: attachment ? [[Buffer.from(attachment), Buffer.from(successor)]] : [],
      };
    }
    function branch(
      at: "before-lock" | "before-voting-close" | "before-canvass-close" | "after-canvass-close",
      successor: Uint8Array,
      amendment: Signed,
      attachment: Uint8Array | null = amendment.body,
    ) {
      const entries = ceremony.map((r) => r.entry);
      const stream: Uint8Array[] = ceremony.flatMap(pairBytes);
      function add(r: Signed, ...attachments: Uint8Array[]) {
        entries.push(r.entry);
        stream.push(...pairBytes(r), ...attachments);
      }
      if (at === "before-lock") add(amendment, successor);
      add(lock, raw, head, leaf, oldKey);
      if (at === "before-voting-close") add(amendment, successor);
      const voting = close("voting", entries, fingerprints(stream));
      add(voting);
      if (at === "before-canvass-close") add(amendment, successor);
      const canvass = close("canvass", entries, fingerprints(stream));
      add(canvass);
      if (at === "after-canvass-close") add(amendment, successor);
      return frameAmendedCanvass(
        {
          rules: rulesView(entries, successor, attachment),
          replacements: [],
          ballots: [],
          leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
        },
        [Buffer.from(voting.body), Buffer.from(canvass.body)],
      );
    }
    if (cureAmendment) {
      const successor = bytes(next.with(11, policy.with(3, [31n])));
      const change = amend(1n, pin, successor, null, [
        ["official-act", "Cure deadline extension", []],
      ]);
      const entries = [...ceremony, lock, change].map((r) => r.entry);
      await emitFields([
        pin,
        hk,
        sha256(previousDefinition),
        sha256(successor),
        digest("state", hk, change.id),
        frameDefinition(rulesView(entries, successor, change.body)),
        branch("before-voting-close", successor, change),
        branch("before-canvass-close", successor, change),
        branch("after-canvass-close", successor, change),
      ]);
      process.exit(0);
    }
    const extend = amend(1n, pin, retention, null, evidence);
    const rename = amend(1n, pin, immutable, null, evidence);
    const foreign = amend(1n, pin, immutable, null, evidence, [authority.record, reviewer.record]);
    const future = amend(1n, pin, retention, null, evidence, undefined, 2n);
    const badEvidence = amend(1n, pin, retention, null, [["reserved", "Test", []]]);
    const city = arrayAt(next, 8, 0);
    const rearranged = bytes(next.with(8, [city.with(9, arrayAt(city, 9).toReversed())]));
    const keep = amend(1n, pin, rearranged, "count", []);
    await emitFields([
      pin,
      hk,
      branch("before-lock", retention, extend),
      branch("before-voting-close", retention, extend),
      branch("before-canvass-close", retention, extend),
      branch("after-canvass-close", retention, extend),
      branch("after-canvass-close", immutable, rename),
      branch("before-voting-close", immutable, rename),
      branch("before-canvass-close", immutable, rename),
      branch("before-canvass-close", immutable, foreign),
      branch("before-canvass-close", retention, future),
      branch("before-canvass-close", retention, badEvidence),
      branch("after-canvass-close", immutable, rename, extend.body),
      branch("after-canvass-close", immutable, rename, null),
      branch("before-voting-close", rearranged, keep),
      branch("before-canvass-close", rearranged, keep),
    ]);
    process.exit(0);
  }
  if (mixed) {
    assert(extra);
    const { quiet, active } = extra;
    // Library survives in slot zero. Either reorder city options or remove city
    // and later add back its exact original body. Neither may revive old parts.
    const city = arrayAt(definition, 8, 0);
    const library = arrayAt(definition, 8, 1);
    const secondVersion = definition.with(3, [2n, [pin]]);
    const reordered = secondVersion.with(8, [library, city.with(9, arrayAt(city, 9).toReversed())]);
    const next = bytes(
      restored
        ? secondVersion.with(8, [library]).with(
            9,
            arrayAt(definition, 9).map((style) => arrayAt(style).with(4, [arrayAt(style, 4, 0)])),
          )
        : reordered,
    );
    const update = amend(1n, pin, next, "void", []);
    let state = digest("state", hk, update.id);
    const restoration: Uint8Array[] = [];
    if (restored) {
      const original = bytes(definition.with(3, [3n, [sha256(next)]]).with(8, [library, city]));
      const add = amend(2n, sha256(next), original, null, []);
      state = digest("state", state, add.id);
      restoration.push(...pairBytes(add), original);
    }
    const sealed = sealParts([
      "--districts",
      ballotHash(primary, oldId, 1n),
      ballotHash(active, active.id, 1n, state),
    ]);
    const oldCity = item(sealed, 0),
      newCity = item(sealed, 1),
      oldLibrary = item(sealed, 3),
      newLibrary = item(sealed, 4);
    const prior = header(
      oldId,
      1n,
      [
        ["city", sha256(oldCity)],
        ["library", sha256(oldLibrary)],
      ],
      voter,
      primary,
      0n,
    );
    const signCurrent = () =>
      header(
        active.id,
        1n,
        [
          ["library", sha256(newLibrary)],
          ["city", sha256(newCity)],
        ],
        active.owner,
        active,
        restored ? 2n : 1n,
      );
    const current = signCurrent();
    const submitted: Uint8Array[] = [...ceremony, lock, prior, update, current].map((r) => r.entry);
    if (restored) submitted.splice(9, 0, item(restoration, 0));
    const roll = [leaf, oldKey, quiet.leaf, quiet.credential, active.leaf, active.credential];
    const stream = [
      ...ceremony.flatMap(pairBytes),
      ...pairBytes(lock),
      raw,
      head,
      ...roll,
      ...pairBytes(prior),
      oldCity,
      oldLibrary,
      ...pairBytes(update),
      next,
      ...restoration,
      ...pairBytes(current),
      newLibrary,
      newCity,
    ];
    const voting = close("voting", submitted, fingerprints(stream));
    const beforeCanvass = [...submitted, voting.entry];
    const root = treeHash(beforeCanvass);
    const beforeStream = [...stream, ...pairBytes(voting)];
    const canvass = close("canvass", beforeCanvass, fingerprints(beforeStream));
    const entries = [...beforeCanvass, canvass.entry];
    const closedStream = [...beforeStream, ...pairBytes(canvass)];
    // Independent products from the original signed slots. Every negative
    // uses honest share proofs for its intentionally incorrect contributors.
    const oldC = columns(oldCity, [1n, 0n]),
      newC = columns(newCity, [0n, 1n]);
    const oldL = columns(oldLibrary, [0n, 1n], "library"),
      newL = columns(newLibrary, [1n, 0n], "library");
    const group = (id: string, nonce: bigint, totals: bigint[], ...inputs: (typeof oldC)[]) => {
      const aggregate = [0, 1].flatMap((i) =>
        (["alpha", "beta"] as const).map((field) => {
          const product = inputs.reduce((p, x) => (p * item(x, i)[field]) % P, 1n);
          return residue(product);
        }),
      );
      return [
        [[["ward", "voter"]], BigInt(inputs.length), totals, sharesFor(aggregate, root, nonce, id)],
      ];
    };
    const count = (id: string, groups: Value[], earlier?: Signed) => {
      const blocks = earlier ? [...closedStream, ...pairBytes(earlier)] : closedStream;
      return row(
        "count-row",
        [id, "sum", groups, fingerprints(blocks)],
        [id, "sum"],
        authority.record,
        hk,
      );
    };
    const c = group("city", 100n, [0n, 1n], newC);
    const l = group("library", 200n, [1n, 1n], oldL, newL);
    const cityFirst = count("city", c),
      libraryFirst = count("library", l);
    const packet = (start: Signed, end: Signed) => [
      note([...entries, start.entry, end.entry]),
      ...pairBytes(end),
    ];
    const fields = [
      raw,
      pin,
      hk,
      head,
      ...roll, // 0–9
      ...entries.filter((_, i) => !restored || i !== 9),
      ...ceremony.map((r) => r.body), // 10–21 entries, 22–27 ceremony bodies
      lock.body,
      prior.body,
      oldCity,
      oldLibrary,
      update.body,
      next,
      current.body,
      newLibrary,
      newCity,
      voting.body,
      canvass.body,
      note(entries), // 28–39
      ...pairBytes(libraryFirst),
      ...packet(libraryFirst, count("city", c, libraryFirst)), // 40–44
      ...packet(
        libraryFirst,
        count("city", group("city", 300n, [1n, 1n], oldC, newC), libraryFirst),
      ), // 45–47
      ...packet(libraryFirst, count("city", group("city", 400n, [1n, 0n], oldC), libraryFirst)), // 48–50
      ...pairBytes(cityFirst),
      ...packet(cityFirst, count("library", l, cityFirst)), // 51–55
      ...packet(cityFirst, count("library", group("library", 500n, [1n, 0n], newL), cityFirst)), // 56–58
      ...packet(
        cityFirst,
        count("library", group("library", 600n, [2n, 0n], oldC, newL), cityFirst),
      ), // 59–61
      note([...entries, libraryFirst.entry, cityFirst.entry]), // 62 city fingerprint missing preceding row
      ...restoration, // 63–65 optional second amendment entry, body and definition
    ];
    assert.equal(fields.length, restored ? 66 : 63);
    if (disputes) {
      // Keep the tracker but change the signed entry. The other fork
      // reorders city options instead of removing the contest.
      const rival = signCurrent();
      const alternate = bytes(reordered);
      const change = amend(1n, pin, alternate, "void", []);
      const early = submitted.slice(0, 8);
      fields.push(
        note(early),
        note(submitted),
        ...pairBytes(rival),
        note(submitted.with(10, rival.entry)),
        ...pairBytes(change),
        alternate,
        note([...early, change.entry]),
      );
    }
    await emitFields(fields);
    process.exit(0);
  }
  const linked = definition.with(3, [2n, [pin]]);
  const second = hoursExample
    ? linked.with(4, arrayAt(linked, 4).with(5, options[1] === "shortening" ? 175n : 250n))
    : linked.with(8, [corrected]);
  const v2 = bytes(second);
  const optionsBefore = arrayAt(corrected, 9);
  const finalContest = corrected.with(
    9,
    dropOption ? optionsBefore.slice(0, 1) : optionsBefore.toReversed(),
  );
  let third = second.with(3, [3n, [sha256(v2)]]).with(8, [finalContest]);
  if (dropOption) {
    third = third.with(
      9,
      arrayAt(second, 9).map((style) => arrayAt(style).with(4, [["city", ["yes"]]])),
    );
  }
  const v3 = bytes(third);
  const changed = bytes(
    second.with(10, arrayAt(second, 10).with(0, keys(reviewer)).with(1, keys(issuer))),
  );
  const correction = [["correction", "Test notice 12", []]];
  const title = hoursExample
    ? amend(
        1n,
        pin,
        v2,
        null,
        options[1] === "uncited" ? [] : [["official-act", "Rehearsal notice 12", []]],
        options[1] === "wrong-signer" ? [issuer.record, authority.record] : undefined,
      )
    : amend(1n, pin, v2, "count", correction);
  const optionsChanged = amend(2n, sha256(v2), v3, "void", []);
  const state1 = digest("state", hk, title.id);
  const state2 = digest("state", state1, optionsChanged.id);
  if (chapterFourRefusals) {
    // Each alternate has a real amendment and its own cosigned log root. Share
    // the lock, ceremony, successor and ballot bytes between the six replays.
    const roles = arrayAt(second, 10);
    const witnessQuorum = arrayAt(roles, 3);
    const witnessRows = arrayAt(witnessQuorum, 0);
    const withNewKey = witnessRows.with(0, arrayAt(witnessRows, 0).with(1, named(key())));
    const swappedWitness = bytes(second.with(10, roles.with(3, witnessQuorum.with(0, withNewKey))));
    const keyChange = amend(1n, pin, swappedWitness, "count", correction);

    const thirdChoice = ["unsure", "choice", [], [], [["en", "Undecided"]], []];
    const expanded = arrayAt(definition, 8, 0).with(9, [...optionsBefore, thirdChoice]);
    const policy = arrayAt(linked, 11);
    const larger = arrayAt(policy, 11).with(1, 3n).with(2, 3n);
    const styles = arrayAt(linked, 9).map((style) =>
      arrayAt(style).with(4, [["city", ["no", "yes", "unsure"]]]),
    );
    const added = bytes(
      linked.with(8, [expanded]).with(9, styles).with(11, policy.with(11, larger)),
    );
    const dropEarlier = amend(1n, pin, added, "void", []);
    const keepEarlier = amend(1n, pin, added, "count", []);

    const part = item(sealParts(["--scale", ballotHash(primary, oldId, 1n)]), 0);
    const original = ballot(oldId, 1n, part, voter);
    const opening = [...ceremony, lock].map((r) => r.entry);
    const heads = [
      [title.entry],
      [keyChange.entry],
      [dropEarlier.entry],
      [keepEarlier.entry],
      [original.entry, title.entry],
      [title.entry, original.entry],
    ].map((tail) => note([...opening, ...tail]));
    await emitFields([
      pin,
      hk,
      raw,
      head,
      lock.body,
      ...opening,
      ...ceremony.map((r) => r.body), // 0–17
      ...pairBytes(title),
      v2,
      ...pairBytes(keyChange),
      swappedWitness, // 18–23
      ...pairBytes(dropEarlier),
      ...pairBytes(keepEarlier),
      added, // 24–28
      ...pairBytes(original),
      part,
      leaf,
      oldKey, // 29–33
      ...heads, // 34–39
    ]);
    process.exit(0);
  }
  if (recordingStages) {
    // Fork one signed test election before any ballot. Each branch changes
    // only the indicated rule or credential. Sign even the refused history
    // so full replay, independently of append, must judge its eligibility.
    assert(extra);
    const { quiet, active } = extra;
    const sealed = sealParts([
      "--scale",
      ballotHash(primary, oldId, 1n),
      ballotHash(primary, newId, 1n),
      ballotHash(primary, oldId, 1n, state1),
    ]);
    const change = reissue();
    const opening = [...ceremony, lock].map((r) => Buffer.from(r.entry));
    const original = ballot(oldId, 1n, item(sealed, 0), voter);
    const replacedNote = Buffer.from(note([...opening, change.entry]));
    const fields: Uint8Array[] = [pin, hk];
    for (const branch of ["fixed", "replaced", "amended", "retired"]) {
      const amended = branch === "amended";
      const replaced = branch === "replaced";
      const reissued = replaced || branch === "retired";
      const prior = amended
        ? [...opening, Buffer.from(title.entry)]
        : reissued
          ? [...opening, Buffer.from(change.entry)]
          : opening;
      const part = item(sealed, amended ? 2 : replaced ? 1 : 0);
      const cast = amended
        ? ballot(oldId, 1n, part, voter, primary, 1n)
        : replaced
          ? ballot(newId, 1n, part, replacement)
          : original;
      const credential = Buffer.from(replaced ? newKey : oldKey);
      const after = [...prior, Buffer.from(cast.entry)];
      const signed = Buffer.from(note(after));
      const history = (next: boolean) =>
        frameAdmissions({
          rules: {
            locked: Buffer.from(raw),
            head: Buffer.from(head),
            lock: Buffer.from(lock.body),
            prior: [],
            entries: next ? after : prior,
            note: next ? signed : reissued ? replacedNote : Buffer.from(note(prior)),
            ceremony: ceremony.map((r) => Buffer.from(r.body)),
            changes: amended ? [[Buffer.from(title.body), Buffer.from(v2)]] : [],
          },
          leaves: [
            [Buffer.from(leaf), Buffer.from(oldKey)],
            [Buffer.from(quiet.leaf), Buffer.from(quiet.credential)],
            [Buffer.from(active.leaf), Buffer.from(active.credential)],
          ],
          replacements: reissued
            ? [[opening.length, Buffer.from(change.body), Buffer.from(newKey)]]
            : [],
          ballots: next ? [[Buffer.from(cast.body), credential, [part]]] : [],
        });
      fields.push(
        history(false),
        cast.entry,
        cast.body,
        credential,
        part,
        cast.id,
        signed,
        history(true),
      );
    }
    await emitFields(fields);
    process.exit(0);
  }
  if (amendedAudit) {
    assert(extra);
    const { quiet, active } = extra;
    // Each body, including every negative case, has its own honest proof
    // for its declared state, credential and revision.
    const targets = [
      ballotHash(primary, oldId, 1n),
      ballotHash(primary, newId, 2n, state2),
      ballotHash(active, active.id, 1n, state1),
      ballotHash(primary, newId, 2n, state1),
      ballotHash(primary, oldId, 2n, state2),
      ballotHash(primary, newId, 3n, state2),
    ];
    let sealed: Buffer[];
    if (dropOption) {
      const batch = (indices: number[]) => indices.map((i) => item(targets, i));
      const wide = sealParts(["--scale", ...batch([0, 2, 3])]);
      const narrow = sealParts(["--capacity", "1", "1", ...batch([1, 4, 5])]);
      sealed = [
        item(wide, 0),
        item(narrow, 0),
        item(wide, 1),
        item(wide, 2),
        item(narrow, 1),
        item(narrow, 2),
      ];
    } else {
      sealed = sealParts(["--scale", ...targets]);
    }
    assert.equal(sealed.length, 6);
    const west1 = ballot(oldId, 1n, item(sealed, 0), voter);
    const west2 = ballot(newId, 2n, item(sealed, 1), replacement, primary, 2n);
    const east1 = ballot(active.id, 1n, item(sealed, 2), active.owner, active, 1n);
    const change = reissue();
    const before = [...ceremony, lock, west1, title, east1, optionsChanged].map((r) => r.entry);
    const after = [...before, change.entry, west2.entry];
    const alternate = (r: Signed, i: number) => [
      ...pairBytes(r),
      item(sealed, i),
      note([...before, change.entry, r.entry]),
    ];
    const wrongRoll = reissue(active.id);
    const fields = [
      raw,
      pin,
      hk,
      head,
      leaf,
      newKey,
      note(after),
      lock.body,
      west2.body, // 0–8
      ...after, // 9–21: ceremony, lock, West, title, East, reorder, reissue, West
      ...ceremony.map((r) => r.body), // 22–27
      item(sealed, 1),
      change.body,
      west1.body,
      oldKey,
      item(sealed, 0), // 28–32
      quiet.leaf,
      quiet.credential,
      active.leaf,
      active.credential,
      east1.body,
      item(sealed, 2), // 33–38
      title.body,
      v2,
      optionsChanged.body,
      v3, // 39–42
      ...[8, 9, 10, 11, 12].map((n) => note(after.slice(0, n))), // 43–47
      ...alternate(ballot(newId, 2n, item(sealed, 3), replacement, primary, 1n), 3), // 48–51 stale state
      ...alternate(ballot(oldId, 2n, item(sealed, 4), voter, primary, 2n), 4), // 52–55 retired credential
      ...alternate(ballot(newId, 3n, item(sealed, 5), replacement, primary, 2n), 5), // 56–59 skipped revision
      ...pairBytes(wrongRoll),
      note([...before, wrongRoll.entry, west2.entry]), // 60–62 unrelated old id
      note([...before, west2.entry, change.entry]), // 63 new credential used before reissue
    ];
    assert.equal(fields.length, 64);
    if (hoursExample && options[1] === "install-close") {
      const fixture = amendedFixture(fields.map((b) => Buffer.from(b)));
      const pins = { definition: fixture.pin, election: fixture.election };
      const frozen = before.slice(0, -1);
      assert.equal(frozen.at(-1), east1.entry);
      const voting = close("voting", frozen, []);
      const canvass = close("canvass", [...frozen, voting.entry], []);
      const closedEntries = [...frozen, voting.entry, canvass.entry];
      const signed = note(closedEntries);
      const closedPacket = await checkClose(
        pins,
        item(fixture.prefixes, 2),
        voting,
        canvass,
        signed,
      );
      const { statement, counted } = prepareCount(pins, closedPacket);
      assert.equal(counted, 2);
      const unsigned = decode(limits, statement);
      assert(unsigned.ok && isArray(unsigned.value));
      const count = row(
        "count-row",
        [...unsigned.value],
        unsigned.value.slice(0, 2),
        authority.record,
        hk,
      );
      fields.push(
        ...pairBytes(voting),
        ...pairBytes(canvass),
        signed,
        ...pairBytes(count),
        note([...closedEntries, count.entry]),
        sha256(witness.record.pk),
        sha256(authority.record.pk),
      );
    }
    if (amendedClose) {
      // §8.1 includes the exact new definition after each amendment,
      // even when that change voids a part hashed earlier in the stream.
      const throughReissue = [
        ...ceremony.flatMap(pairBytes),
        ...pairBytes(lock),
        raw,
        head,
        leaf,
        oldKey,
        quiet.leaf,
        quiet.credential,
        active.leaf,
        active.credential,
        ...pairBytes(west1),
        item(sealed, 0),
        ...pairBytes(title),
        v2,
        ...pairBytes(east1),
        item(sealed, 2),
        ...pairBytes(optionsChanged),
        v3,
        ...pairBytes(change),
        newKey,
      ];
      const last = [...pairBytes(west2), item(sealed, 1)];
      const votingStream = [...throughReissue, ...last];
      const voting = close("voting", after, fingerprints(votingStream));
      const reject = decision(handle, [west1.id], "rejected", "reason.affidavit");
      const finish = (entries: Uint8Array[], stream: Uint8Array[], ruling = reject) => {
        const prior = [...entries, ruling.entry];
        const canvass = close("canvass", prior, fingerprints([...stream, ...pairBytes(ruling)]));
        return { canvass, checkpoint: note([...prior, canvass.entry]) };
      };
      const closedEntries = [...after, voting.entry];
      const closedStream = [...votingStream, ...pairBytes(voting)];
      const countContext = (ruling: Signed, end: Signed) => {
        const prior = [...closedEntries, ruling.entry];
        const stream = [...closedStream, ...pairBytes(ruling), ...pairBytes(end)];
        const packet = (groups: Value[], blocks = stream) => {
          const count = row(
            "count-row",
            ["city", "sum", groups, fingerprints(blocks)],
            ["city", "sum"],
            authority.record,
            hk,
          );
          return [note([...prior, end.entry, count.entry]), count.entry, count.body] as const;
        };
        return { root: treeHash(prior), stream, packet };
      };
      const aggregate = (index: number, marks: bigint[]) =>
        columns(item(sealed, index), marks).flatMap((c) => [residue(c.alpha), residue(c.beta)]);
      if (privateCanvass) {
        const { view } = amendedFixture(fields.map((field) => Buffer.from(field)));
        const { checkPrivateCanvass } = await import("./private-canvass.ts");
        await checkPrivateCanvass(
          hex(pin),
          hex(hk),
          view,
          registrationOpenings,
          (salt, person) => Buffer.from(digest("reg-commit", salt, person)),
          (target, status, reason, wrongKey) => {
            const ruling = decision(
              target,
              [],
              status,
              reason,
              wrongKey ? witness.row : authority.row,
            );
            const { canvass, checkpoint: witnessed } = finish(closedEntries, closedStream, ruling);
            const entries = [...closedEntries, ruling.entry, canvass.entry].map((entry) =>
              Buffer.from(entry),
            );
            const packet = frameAmendedCanvass(
              { ...view, rules: { ...view.rules, entries, note: Buffer.from(witnessed) } },
              [voting.body, ruling.body, canvass.body].map((body) => Buffer.from(body)),
            );
            const finalTally = () => {
              const context = countContext(ruling, canvass);
              // East's city part was voided by the amendment. Only the newest West ballot can contribute.
              const withWest = wardGroup(sharesFor(aggregate(1, [0n, 1n]), context.root, 100n));
              const activeWest = !target.equals(handle) || status === "accepted";
              const signCount = (groups: Value[]) => {
                const [finalNote, entry, body] = context.packet(groups);
                return {
                  entry: Buffer.from(entry),
                  result: frameAmendedTally(packet, Buffer.from(finalNote), [
                    [Buffer.from(entry), Buffer.from(body)],
                  ]),
                };
              };
              const good = signCount(activeWest ? withWest : []);
              const wrong = signCount(activeWest ? [] : withWest);
              return { good: good.result, wrong: wrong.result, entries: [...entries, good.entry] };
            };
            return { packet, body: Buffer.from(ruling.body), tally: finalTally };
          },
        );
        process.exit(0);
      }
      const full = finish(closedEntries, closedStream);
      fields.push(
        full.checkpoint,
        ...pairBytes(voting),
        ...pairBytes(reject),
        ...pairBytes(full.canvass),
      ); // 64–70
      // Keep all roots and signatures valid. Omit just the new definition
      // from one fingerprint, retaining the entry and signed amendment.
      const badCanvass = finish(
        closedEntries,
        closedStream.filter((block) => block !== v3),
      );
      fields.push(badCanvass.checkpoint, ...pairBytes(badCanvass.canvass)); // 71–73
      const wrong = close(
        "voting",
        after,
        fingerprints(votingStream.filter((block) => block !== v2)),
      );
      const badVoting = finish([...after, wrong.entry], [...votingStream, ...pairBytes(wrong)]);
      fields.push(badVoting.checkpoint, ...pairBytes(wrong), ...pairBytes(badVoting.canvass)); // 74–78
      // Move West's second header after a genuine, independently signed
      // deadline, updating both roots and both fingerprints for this order.
      const early = close("voting", after.slice(0, -1), fingerprints(throughReissue));
      const late = finish(
        [...after.slice(0, -1), early.entry, west2.entry],
        [...throughReissue, ...pairBytes(early), ...last],
      );
      fields.push(late.checkpoint, ...pairBytes(early), ...pairBytes(late.canvass)); // 79–83
      const mismatched = decision(handle, [east1.id], "rejected", "reason.affidavit");
      const wrongTarget = finish(closedEntries, closedStream, mismatched);
      fields.push(
        wrongTarget.checkpoint,
        ...pairBytes(mismatched),
        ...pairBytes(wrongTarget.canvass),
      ); // 84–88
      // Same signed voting close. Two canvasses disagree about the only
      // header whose city part survives both amendments.
      const acceptWest = decision(handle, [west2.id], "accepted", "reason.eligible");
      const rejectWest = decision(handle, [west2.id], "rejected", "reason.affidavit");
      const accepted = finish(closedEntries, closedStream, acceptWest);
      const rejected = finish(closedEntries, closedStream, rejectWest);
      fields.push(accepted.checkpoint, ...pairBytes(acceptWest), ...pairBytes(accepted.canvass)); // 89–93
      fields.push(rejected.checkpoint, ...pairBytes(rejectWest), ...pairBytes(rejected.canvass)); // 94–98
      assert.equal(fields.length, 99);
      if (amendedTally) {
        // The reordered definition is [no, yes]. Only West revision two
        // contributes to city. East still has a selected header but no part.
        assert.deepEqual(
          arrayAt(finalContest, 9).map((o) => item(arrayAt(o), 0)),
          ["no", "yes"],
        );
        const retained = aggregate(1, [0n, 1n]);
        const voided = aggregate(2, [1n, 0n]);
        const together = products(item(sealed, 1), item(sealed, 2));
        const base = countContext(reject, full.canvass);
        const empty = countContext(rejectWest, rejected.canvass);
        const yes = countContext(acceptWest, accepted.canvass);
        const openings = sharesFor(retained, base.root, 100n);
        fields.push(
          ...base.packet(wardGroup(openings)), // 99–101 valid West in [no, yes] order
          ...base.packet(wardGroup(openings, [1n, 0n])), // 102–104 reversed totals
          ...base.packet(wardGroup(sharesFor(together, base.root, 200n), [1n, 1n], 2n)), // 105–107 counts East too
          ...base.packet(wardGroup(sharesFor(voided, base.root, 300n), [1n, 0n])), // 108–110 substitutes only East
          ...empty.packet([]), // 111–113 West rejected, East has no city part
          ...base.packet(
            wardGroup(openings),
            base.stream.filter((block) => block !== v3),
          ), // 114–116 omitted v3
          ...yes.packet(wardGroup(sharesFor(retained, yes.root, 400n))), // 117–119 explicit acceptance
          ...yes.packet(wardGroup(openings)), // 120–122 proofs from a different canvass root
        );
        assert.equal(fields.length, 123);
      }
    }
    await emitFields(fields);
    process.exit(0);
  }
  const badFirst = [
    amend(1n, pin, v2, "count", correction, [authority.record, reviewer.record]),
    amend(1n, pin, v2, "count", correction, [issuer.record, authority.record]),
    amend(1n, sha256(v2), v2, "count", correction),
    amend(2n, pin, v2, "count", correction),
    amend(1n, pin, changed, "count", correction),
  ];
  const badEffect = amend(2n, sha256(v2), v3, "count", []);
  const policy = arrayAt(second, 11);
  const zeroRoll = bytes(second.with(11, policy.with(11, arrayAt(policy, 11).with(3, 0n))));
  const shrink = amend(1n, pin, zeroRoll, "count", correction);
  const restoredRoll = bytes(definition.with(3, [3n, [sha256(zeroRoll)]]));
  const restore = amend(2n, sha256(zeroRoll), restoredRoll, "count", correction);
  const future = amend(1n, pin, v2, "count", correction, undefined, 2n);
  const sealed = sealParts([
    "--scale",
    ballotHash(primary, oldId, 1n, state2),
    ballotHash(primary, oldId, 1n),
  ]);
  const current = ballot(oldId, 1n, item(sealed, 0), voter, primary, 2n);
  const stale = ballot(oldId, 1n, item(sealed, 1), voter);
  const prefix = [...ceremony, lock].map((r) => r.entry);
  const both = [...prefix, title.entry, optionsChanged.entry];
  // Before either amendment the state-zero ballot is current. These
  // checkpoints reuse the exact signed headers at three successive cuts.
  const first = [...prefix, stale.entry];
  const changedAfterFirst = [...first, title.entry, optionsChanged.entry];
  // Each alternate has a fresh cosigned checkpoint over its own entries.
  const originalCity = arrayAt(definition, 8, 0);
  const opts = arrayAt(originalCity, 9);
  const sameId = bytes(
    linked
      .with(8, [originalCity.with(9, opts.with(0, arrayAt(opts, 0).with(1, "blank")))])
      .with(11, policy.with(10, [31n, 41n])),
  );
  const identityBranches = (["void", "count"] as const).flatMap((effect) => {
    const change = amend(1n, pin, sameId, effect, correction);
    return pairBytes(change).concat(note([...prefix, change.entry]));
  });
  const fields = [
    raw,
    pin,
    hk,
    v2,
    v3,
    ...pairBytes(title),
    ...pairBytes(optionsChanged), // 0–8
    ...badFirst.flatMap(pairBytes),
    changed,
    ...pairBytes(badEffect), // 9–21
    head,
    lock.body,
    ...prefix,
    ...ceremony.map((r) => r.body), // 22–36
    ...pairBytes(current),
    item(sealed, 0),
    ...pairBytes(stale),
    item(sealed, 1),
    oldKey,
    leaf, // 37–44
    note([...both, current.entry]),
    note([...both, stale.entry]), // 45–46
    ...badFirst.map((r) => note([...prefix, r.entry])), // 47–51
    note([...prefix, title.entry, badEffect.entry]),
    state1,
    state2,
    note(both), // 52–55
    note(first),
    note(changedAfterFirst),
    note([...changedAfterFirst, current.entry]), // 56–58
    zeroRoll,
    ...pairBytes(shrink),
    note([...prefix, shrink.entry]), // 59–62
    restoredRoll,
    ...pairBytes(restore),
    note([...prefix, shrink.entry, restore.entry]), // 63–66
    ...pairBytes(future),
    note([...prefix, future.entry]), // 67–69
    sameId,
    ...identityBranches, // 70–76
  ];
  assert.equal(fields.length, 77);
  await emitFields(fields);
  process.exit(0);
}

// Profiling only. Each registered key signs one unique header. Use the same
// shape and alternate the selected column at every scale, including odd N.
if (countyDirectory) {
  const { generateCountyHistory } = await import("./county-generator.ts");
  await generateCountyHistory(
    countyDirectory,
    {
      definition: raw,
      pin,
      code: hk,
      head,
      lock,
      ceremony,
      roll: countyFiles ? scaled.map((v) => ({ leaf: v.leaf, credential: v.credential })) : scaled,
      note,
      close,
      binding: (i) => {
        const v = item(scaled, i);
        return Buffer.from(ballotHash(v, v.id, 1n), "hex");
      },
      sign: (i, part) => {
        const v = item(scaled, i);
        return ballot(v.id, 1n, part, v.owner, v);
      },
    },
    countyPacket
      ? async (dir, evidence) => {
          // The staged history already contains every signed ballot. Drop the private
          // test signing closures before generating the two shuffles.
          if (countyFiles) scaled.length = 0;
          const { writeCountyPacket } = await import("./county-packet.ts");
          const { countySum } = await import("./county-sum.ts");
          return writeCountyPacket(dir, {
            ...evidence,
            ...(countyAligned ? { chunkRows: 16 } : {}),
            ...(countyFiles ? { filesOnly: true, chunkRows: scale === 65 ? 16 : 2048 } : {}),
            pin,
            code: hk,
            unit: digest("mix-unit", hk, "city-mix", ["city"], 0n),
            signers: guardians.map((guardian) => guardian.keys.row),
            polynomial: guardianShareAt,
            canvass: authority.record,
            note,
            signRow: (kind, fields, projection) =>
              row(
                kind,
                fields,
                projection,
                kind === "count-row" ? authority.record : authority.row,
                hk,
              ),
            groups: (rows, root) => countySum(rows, root, sharesFor),
          });
        }
      : undefined,
  );
  process.exit(0);
}
if (scale) {
  const aggregate = Array<bigint>(capacity ? 2 * capacity.width : blankColumn ? 6 : 4).fill(1n);
  // The first voter receives no individual decision. The second voter receives
  // a decision on the last return when the election requires review.
  const winners = new Set(
    matrix && !capacity
      ? [...(matrix.acceptance === "auto" ? [0] : []), scaledCasts.length - 1]
      : scaledCasts.keys(),
  );
  if (rejectLatest) {
    winners.delete(2);
    winners.add(1);
  }
  const votes = scaledCasts.map(({ account: x, revision }, i) => {
    const part = item(parts, i);
    const vote = {
      signed: ballot(x.id, revision, part, x.owner, x),
      part,
      credential: x.credential,
    };
    if (countyHistory) return vote;
    const first = i % 2 === 0 ? 1n : 0n;
    const marks = voteForTwo
      ? [1n, 0n, 1n]
      : capacity
        ? Array.from({ length: capacity.width }, (_, j) => (j < capacity.limit ? first : 0n))
        : blankColumn
          ? item(
              [
                [0n, 0n, 1n],
                [0n, 0n, 0n],
                [1n, 1n, 0n],
              ],
              i,
            )
          : [first, twoMarks ? first : 1n - first];
    const coordinates = columns(part, marks).flatMap((c) => [c.alpha, c.beta]);
    if (winners.has(i))
      coordinates.forEach((n, j) => {
        aggregate[j] = (item(aggregate, j) * n) % P;
      });
    return vote;
  });
  if (approvalPair) {
    const account = item(scaled, 1);
    const good = item(parts, 1);
    // Both provers receive this same second voter's seed, ballot hash and [0,0].
    const limited = item(
      sealParts([
        "--capacity",
        "2",
        "1",
        ...scaledCasts.map(({ account: a, revision }) => ballotHash(a, a.id, revision)),
      ]),
      1,
    );
    const locked = [...ceremony, lock].map((r) => Buffer.from(r.entry));
    const history = frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(note(locked)),
        prior: [],
        entries: locked,
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: [],
      },
      leaves: scaled.map((a) => [Buffer.from(a.leaf), Buffer.from(a.credential)]),
      replacements: [],
      ballots: [],
    });
    const { approvalSubmissions } = await import("./wire-proofs.ts");
    const signed = approvalSubmissions(good, limited, account.credential, (part) =>
      ballot(account.id, 1n, part, account.owner, account),
    );
    await emitFields([pin, hk, history, ...signed]);
    process.exit(0);
  }
  if (guardedScale) {
    // No checkpoint here. The supervised poll owns both signing keys.
    const opening = [...ceremony, lock].map((r) => r.entry);
    await emitFields([
      pin,
      hk,
      raw,
      head,
      lock.body,
      checkpoint(opening),
      ...opening,
      ...ceremony.map((r) => r.body),
      ...scaled.flatMap((v) => [v.leaf, v.credential]),
      ...votes.flatMap((v) => [...pairBytes(v.signed), v.part, v.signed.id]),
    ]);
    process.exit(0);
  }
  const ballotParts = (part: Uint8Array, index: number) =>
    libraryPart && index === 0 ? [part, libraryPart] : [part];
  const admission = votes.map((v, i) => ({
    entry: v.signed.entry,
    blocks: [...pairBytes(v.signed), ...ballotParts(v.part, i)],
  }));
  const changes: [number, Uint8Array, Uint8Array][] = [];
  if (matrix?.replacement === "reissue") {
    const second = item(scaled, 1);
    const change = reissue(second.id, second.handle, newId);
    changes.push([ceremony.length + 1 + 2, change.body, newKey]);
    admission.splice(2, 0, { entry: change.entry, blocks: [...pairBytes(change), newKey] });
  }
  const entries = [...ceremony.map((r) => r.entry), lock.entry, ...admission.map((r) => r.entry)];
  if (affidavit) {
    const { affidavitFields } = await import("./affidavit-fixture.ts");
    const owner = item(scaled, 1);
    const other = item(scaled, 0);
    const fields = affidavitFields(
      hk,
      owner.handle,
      other.handle,
      item(votes, 1).signed.id,
      owner.owner.sign,
      other.owner.sign,
      owner.credential,
      (last) => {
        const prefix = [...entries, last];
        return frameAdmissions({
          rules: {
            locked: Buffer.from(raw),
            head: Buffer.from(head),
            lock: Buffer.from(lock.body),
            note: Buffer.from(note(prefix)),
            prior: [],
            entries: prefix.map((e) => Buffer.from(e)),
            ceremony: ceremony.map((r) => Buffer.from(r.body)),
            changes: [],
          },
          leaves: scaled.map((a) => [Buffer.from(a.leaf), Buffer.from(a.credential)]),
          replacements: changes.map(([pos, body, credential]) => [
            pos,
            Buffer.from(body),
            Buffer.from(credential),
          ]),
          ballots: votes.map((b) => [
            Buffer.from(b.signed.body),
            Buffer.from(b.credential),
            [b.part],
          ]),
        });
      },
    );
    await emitFields([pin, hk, ...fields]);
    process.exit(0);
  }
  if (votingRoster) {
    const account = item(scaled, 0);
    const vote = item(votes, 0);
    const history = frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(note(entries)),
        prior: [],
        entries: entries.map((entry) => Buffer.from(entry)),
        ceremony: ceremony.map((r) => Buffer.from(r.body)),
        changes: [],
      },
      leaves: [[Buffer.from(account.leaf), Buffer.from(account.credential)]],
      replacements: [],
      ballots: [[Buffer.from(vote.signed.body), Buffer.from(vote.credential), [vote.part]]],
    });
    // The general verifier accepts a quorum at any increasing set of enrolled
    // indices. The local producer can only attach one signature at index 0.
    const projection = ["voting", BigInt(entries.length), treeHash(entries)];
    const statement = [...projection, []];
    const message = preimage("id", [hk, "close-row", 1n, statement]);
    const signatures = panel.map((member, i) => [
      BigInt(i),
      member.record.sign(message, Buffer.from("sv2/" + recordType + "/close-row")).sig,
    ]);
    const signed = (indices: number[]) => {
      const body = bytes([...statement, indices.map((i) => item(signatures, i))]);
      return [bytes(["close-row", 1n, 1n, sha256(message), sha256(body), projection]), body];
    };
    await emitFields([
      pin,
      hk,
      history,
      witness.record.pk,
      item(panel, 1).record.pk,
      witness.row.pk,
      authority.record.pk,
      ...signed([0]),
      ...signed([1]),
      ...signed([0, 1]),
    ]);
    process.exit(0);
  }
  const stream = [
    ...ceremony.flatMap(pairBytes),
    ...pairBytes(lock),
    raw,
    ...(presetRaw && presetCase !== "omitted" && presetCase !== "misordered" ? [presetRaw] : []),
    head,
    ...(presetRaw && presetCase === "misordered" ? [presetRaw] : []),
    ...scaled.flatMap((x) => [x.leaf, x.credential]),
    ...admission.flatMap((event) => event.blocks),
  ];
  const voting = close("voting", entries, fingerprints(stream));
  entries.push(voting.entry);
  stream.push(...pairBytes(voting));
  const decisions: Signed[] = [];
  if (matrix?.acceptance === "reviewed" || rejectLatest) {
    const latest = item(votes, votes.length - 1);
    const ruling = decision(
      item(scaled, 1).handle,
      [latest.signed.id],
      rejectLatest ? "rejected" : "accepted",
      rejectLatest ? "reason.affidavit" : "reason.eligible",
    );
    entries.push(ruling.entry);
    stream.push(...pairBytes(ruling));
    decisions.push(ruling);
  }
  const root = treeHash(entries);
  const canvass = close("canvass", entries, fingerprints(stream));
  entries.push(canvass.entry);
  stream.push(...pairBytes(canvass));
  const evidence = {
    definition: raw,
    canvass: note(entries),
    lock: lock.body,
    head,
    entries,
    ceremony: ceremony.map((r) => r.body),
    roll: scaled.map((x): [Uint8Array, Uint8Array] => [x.leaf, x.credential]),
    changes,
    ballots: votes.map((x, i): [Uint8Array, Uint8Array, Uint8Array[]] => [
      x.signed.body,
      x.credential,
      ballotParts(x.part, i),
    ]),
    bodies: [voting.body, ...decisions.map((d) => d.body), canvass.body],
  };
  if (countyHistory) {
    await emitFields([
      pin,
      hk,
      frameTally({ ...evidence, checkpoint: evidence.canvass, counts: [] }),
    ]);
    process.exit(0);
  }
  if (keyRoster) {
    const closedPacket = frameTally({ ...evidence, checkpoint: evidence.canvass, counts: [] });
    await emitFields([
      pin,
      hk,
      closedPacket,
      authority.record.pk,
      item(canvassPanel, 1).record.pk,
      authority.row.pk,
      witness.record.pk,
    ]);
    process.exit(0);
  }
  const yes = [...winners].filter((i) => i % 2 === 0).length;
  const totals = voteForTwo
    ? [1, 0, 1]
    : capacity
      ? Array.from({ length: capacity.width }, (_, j) => (j < capacity.limit ? yes : 0))
      : blankColumn
        ? [Number(winners.has(2)), Number(winners.has(2)), Number(winners.has(0))]
        : [yes, twoMarks ? yes : winners.size - yes];
  const openings = sharesFor(
    aggregate.map((n) => residue(n)),
    root,
    100n,
  );
  const countWith = (reported: number[]) => {
    const groups = [[[["ward", "voter"]], BigInt(winners.size), reported.map(BigInt), openings]];
    return row(
      "count-row",
      ["city", "sum", groups, fingerprints(stream)],
      ["city", "sum"],
      authority.record,
      hk,
    );
  };
  const packetWith = (reported: Signed, includeExcluded = false) => {
    const rows = [reported];
    if (libraryPart) {
      const factors = columns(libraryPart, [1n], "library").flatMap(({ alpha, beta }) => [
        residue(alpha),
        residue(beta),
      ]);
      const groups =
        winners.has(0) || includeExcluded
          ? [[[["ward", "voter"]], 1n, [1n], sharesFor(factors, root, 200n, "library")]]
          : [];
      rows.push(
        row(
          "count-row",
          ["library", "sum", groups, fingerprints([...stream, ...pairBytes(reported)])],
          ["library", "sum"],
          authority.record,
          hk,
        ),
      );
    }
    return frameTally({
      ...evidence,
      checkpoint: note([...entries, ...rows.map((r) => r.entry)]),
      counts: rows.map((r) => [r.entry, r.body]),
    });
  };
  const count = countWith(totals);
  const final = [...entries, count.entry];
  const packet = packetWith(count);
  if (presetRaw) {
    await emitFields([pin, hk, presetRaw, packet]);
    process.exit(0);
  }
  const pins = { pin: hex(pin), election: hex(hk) };
  if (matrix) {
    const locked = [...ceremony, lock].map((r) => Buffer.from(r.entry));
    const lockedRules = {
      locked: Buffer.from(raw),
      head: Buffer.from(head),
      lock: Buffer.from(lock.body),
      note: Buffer.from(note(locked)),
      entries: locked,
      ceremony: ceremony.map((r) => Buffer.from(r.body)),
      prior: [],
      changes: [],
    };
    const fields = [frameDefinition(lockedRules), packet, pin, hk];
    if (chapterEight && matrix.replacement === "none") {
      const second = item(scaled, 1);
      const part = item(sealParts(["--scale", ballotHash(second, second.id, 2n)]), 0);
      const extraVote = ballot(second.id, 2n, part, second.owner, second);
      const prefix = [...locked, ...votes.map((v) => Buffer.from(v.signed.entry))];
      const history = frameAdmissions({
        rules: { ...lockedRules, entries: prefix, note: Buffer.from(note(prefix)) },
        leaves: scaled.map((v) => [Buffer.from(v.leaf), Buffer.from(v.credential)]),
        replacements: [],
        ballots: votes.map((v) => [
          Buffer.from(v.signed.body),
          Buffer.from(v.credential),
          [v.part],
        ]),
      });
      const { frame } = await import("../remote/format2/recording.ts");
      fields.push(
        history,
        Buffer.concat([
          Buffer.from("SVB1"),
          frame(extraVote.entry),
          frame(extraVote.body),
          frame(second.credential),
          Buffer.of(0, 0, 0, 1),
          frame(part),
        ]),
      );
    }
    if (excludedGroup) fields.push(packetWith(count, true));
    if (voteForTwo) {
      const selected = item(votes, 0);
      fields.push(packetWith(countWith([1, 1, 0])), selected.signed.body, selected.part);
    }
    if (registered) {
      const counted = item(votes, 1);
      fields.push(packetWith(countWith(totals.toReversed())), counted.signed.body, counted.part);
    }
    await emitFields(fields);
    process.exit(0);
  }
  const child = runPublicVerifier(
    ".lake/build/bin/safevote",
    ["verify-tally", "test", pins.pin, pins.election],
    packet,
  );
  if (child.error) throw child.error;
  assert.equal(
    child.status,
    0,
    "--scale " +
      scale +
      " failed CLI verification: " +
      child.stdout.toString() +
      child.stderr.toString(),
  );
  const expected = {
    root: hex(treeHash(final)),
    size: final.length,
    canvassRoot: hex(root),
    counted: winners.size,
    votingUnknown: [],
    canvassUnknown: [],
    contests: [
      {
        id: "city",
        unknown: [],
        groups: [{ cells: [{ unit: "ward", category: "voter" }], ballots: winners.size, totals }],
      },
    ],
  };
  const output = child.stdout.toString();
  assert.match(output, /^[^\r\n]+\n$/);
  assert.deepEqual(JSON.parse(output), expected);
  if (refusalSections) {
    const { checkSectionPriority } = await import("./tally-section-priority.ts");
    checkSectionPriority(pins, evidence, count, note);
    process.exit(0);
  }
  if (quorums) {
    // Keep the common signed rows once. The additional signatures cover
    // exactly the same checkpoint texts and are not used as proof of time.
    const renewal = (rows: Uint8Array[]) => {
      const { text } = readNote(note(rows));
      return printNote({
        text,
        lines: panel
          .slice(1)
          .map(
            (w, i) =>
              makeComposite(text, 1800000000 + rows.length + 11 + i, w.name, w.row.sign).line,
          ),
      });
    };
    const { text } = readNote(note(final));
    const fields = [
      pin,
      hk,
      raw,
      lock.body,
      head,
      ...entries,
      ...ceremony.map((r) => r.body), // 0–20
      item(scaled, 0).leaf,
      item(scaled, 0).credential,
      item(votes, 0).signed.body,
      item(parts, 0), // 21–24
      voting.body,
      canvass.body,
      count.entry,
      count.body, // 25–28
      note(entries),
      note(final),
      renewal(entries),
      renewal(final), // 29–32
      ...[1799990012, 1800010012].map((time) =>
        printNote({ text, lines: [makeComposite(text, time, witnessName, witness.row.sign).line] }),
      ),
      printNote({
        text,
        lines: [makeComposite(text, 1800000012, "witness.example/unknown", key().sign).line],
      }),
    ];
    assert.equal(fields.length, 36);
    await emitFields(fields);
    process.exit(0);
  }
  const directory = options[2] ?? mkdtempSync(join(tmpdir(), "safevote-scale-"));
  if (options[2] !== undefined) mkdirSync(directory, { mode: 0o700 });
  if (laterLock) {
    writeFileSync(join(directory, "previous.bin"), secondDefinition ?? previousDefinition);
    if (secondDefinition) writeFileSync(join(directory, "original.bin"), previousDefinition);
    writeFileSync(join(directory, "locked.bin"), raw);
    // The same election stopped at the lock, with its own witnessed root.
    const prefix = [...ceremony, lock].map((r) => r.entry);
    const publicRows = [head, lock.body, note(prefix), ...prefix, ...ceremony.map((r) => r.body)];
    writeFileSync(
      join(directory, "prefix.txt"),
      publicRows.map((b) => Buffer.from(b).toString("base64")).join("\n") + "\n",
    );
  }
  writeFileSync(join(directory, "definition.bin"), pin);
  writeFileSync(join(directory, "election.bin"), hk);
  writeFileSync(join(directory, "evidence.bin"), packet);
  writeFileSync(join(directory, "report.json"), output.slice(0, -1));
  console.log(JSON.stringify({ directory, ...pins, bytes: packet.length, expected }));
  process.exit(0);
}

const first = ballot(oldId, 1n, item(parts, 0), voter);
if (deviceReceived !== undefined) {
  const { frame } = await import("../remote/format2/recording.ts");
  const entries = [...ceremony, lock, first].map((r) => Buffer.from(r.entry));
  const history = frameAdmissions({
    rules: {
      locked: Buffer.from(raw),
      head: Buffer.from(head),
      lock: Buffer.from(lock.body),
      prior: [],
      entries,
      note: Buffer.from(note(entries)),
      ceremony: ceremony.map((r) => Buffer.from(r.body)),
      changes: [],
    },
    leaves: [[Buffer.from(leaf), Buffer.from(oldKey)]],
    replacements: [],
    ballots: [[Buffer.from(first.body), Buffer.from(oldKey), [item(parts, 0)]]],
  });
  // The intake promises inclusion by the close of this signed voting window.
  const timestamp = BigInt(deviceReceived);
  const received = row("received", [first.id, timestamp, timestamp + 5n], [], intake, hk).body;
  const revision = Buffer.alloc(4);
  revision.writeUInt32BE(1);
  await emitFields([
    pin,
    hk,
    first.id,
    Buffer.concat([first.id, revision, frame(received), frame(history)]),
  ]);
  process.exit(0);
}
const change = reissue();
const second = ballot(newId, 2n, item(parts, 1), replacement);
const before = [...ceremony, lock, first].map((r) => r.entry);
const common = [raw, pin, hk, head, leaf, newKey];
const bodies = ceremony.map((r) => r.body);
const evidence = [item(parts, 1), change.body, first.body, oldKey, item(parts, 0)];
let fields: Uint8Array[];
if (extra) {
  // West votes, replaces the key, East votes, West votes again. The
  // middle registration is authenticated but has no ballot or change.
  const { quiet, active } = extra;
  const third = ballot(active.id, 1n, item(parts, 2), active.owner, active);
  if (otherStyle) {
    // West keeps its real key, style, ballot context and city part, but signs
    // the city-only contest list belonging to East. Both ordinary ballots are controls.
    const city = item(parts, 0);
    const wrong = header(oldId, 1n, [["city", sha256(city)]], voter, primary, 0n);
    const locked = [...ceremony, lock].map((r) => Buffer.from(r.entry));
    const history = frameAdmissions({
      rules: {
        locked: Buffer.from(raw),
        head: Buffer.from(head),
        lock: Buffer.from(lock.body),
        note: Buffer.from(note(locked)),
        entries: locked,
        ceremony: bodies.map((b) => Buffer.from(b)),
        prior: [],
        changes: [],
      },
      leaves: [
        [Buffer.from(leaf), Buffer.from(oldKey)],
        [Buffer.from(quiet.leaf), Buffer.from(quiet.credential)],
        [Buffer.from(active.leaf), Buffer.from(active.credential)],
      ],
      replacements: [],
      ballots: [],
    });
    await emitFields([
      pin,
      hk,
      history,
      oldKey,
      active.credential,
      ...pairBytes(first),
      city,
      item(parts, 3),
      ...pairBytes(third),
      item(parts, 2),
      ...pairBytes(wrong),
    ]);
    process.exit(0);
  }
  if (handoffDistricts) {
    // Continue the 25 opening fields with signed intake requests. The
    // recorder must actually admit each of them and obtain its own note.
    await emitFields([
      ...pairBytes(first),
      item(parts, 0),
      item(parts, 3),
      change.body,
      newKey,
      ...pairBytes(third),
      item(parts, 2),
      ...pairBytes(second),
      item(parts, 1),
      item(parts, 4),
    ]);
    process.exit(0);
  }
  const after = [...before, change.entry, third.entry, second.entry];
  fields = [
    ...common,
    note(after),
    lock.body,
    second.body,
    ...after,
    ...bodies,
    ...evidence,
    quiet.leaf,
    quiet.credential,
    active.leaf,
    active.credential,
    third.body,
    item(parts, 2),
  ];
  assert.equal(fields.length, 37);
  // §8.1 stream: no length frames, every named object follows the body
  // that references it. The lock covers the *original* roll credentials.
  const votingStream = [
    ...ceremony.flatMap(pairBytes),
    ...pairBytes(lock),
    raw,
    head,
    leaf,
    oldKey,
    quiet.leaf,
    quiet.credential,
    active.leaf,
    active.credential,
    ...pairBytes(first),
    item(parts, 0),
    ...(districts ? [item(parts, 3)] : []),
    ...pairBytes(change),
    newKey,
    ...pairBytes(third),
    item(parts, 2),
    ...pairBytes(second),
    item(parts, 1),
    ...(districts ? [item(parts, 4)] : []),
  ];
  if (districts) {
    for (const alternate of [false, true]) {
      const voting = close("voting", after, alternate ? [] : fingerprints(votingStream));
      const nonceOffset = alternate ? 300n : 0n;
      const prior = [...after, voting.entry];
      const root = treeHash(prior);
      const priorStream = [...votingStream, ...pairBytes(voting)];
      const canvass = close("canvass", prior, fingerprints(priorStream));
      const entries = [...prior, canvass.entry];
      const stream = [...priorStream, ...pairBytes(canvass)];
      const open = (part: number, marks: bigint[], id: string, index: bigint, nonce: bigint) => {
        const aggregate = columns(item(parts, part), marks, id).flatMap(({ alpha, beta }) => [
          residue(alpha),
          residue(beta),
        ]);
        return sharesFor(aggregate, root, nonceOffset + nonce, id, index);
      };
      const w = open(1, [0n, 1n], "city", 0n, 100n);
      const e = open(2, [1n, 0n], "city", 1n, 200n);
      const lib = open(4, [1n, 0n], "library", 0n, 300n);
      const cityGroups = (annex = e) => [
        [[["ward", "voter"]], 1n, [0n, 1n], w],
        [[["annex", "voter"]], 1n, [1n, 0n], annex],
      ];
      const libraryGroups = [[[["ward", "voter"]], 1n, [1n, 0n], lib]];
      const count = (id: string, groups: Value[], previous?: Signed) =>
        row(
          "count-row",
          [
            id,
            "sum",
            groups,
            fingerprints(previous ? [...stream, ...pairBytes(previous)] : stream),
          ],
          [id, "sum"],
          authority.record,
          hk,
        );
      const city = count("city", cityGroups());
      const librarySecond = count("library", libraryGroups, city);
      const finish = (a: Signed, b: Signed) => note([...entries, a.entry, b.entry]);
      const closes = [note(entries), ...pairBytes(voting), ...pairBytes(canvass)];
      if (openDistricts !== undefined) {
        assert(openDistricts === 1 || openDistricts === 2);
        const { openDistrictsFixture } = await import("./open-districts-fixture.ts");
        const pieces = [...fields, ...closes, item(parts, 3), item(parts, 4)];
        const closedPacket = frameElection((i) => Buffer.from(item(pieces, i)), {
          canvass: 37,
          checkpoint: 37,
          end: [38, 40],
          bodies: [39, 41],
          first: [42],
          second: [43],
          counts: [],
        });
        const aggregateCity = () => [
          [
            [
              ["ward", "voter"],
              ["annex", "voter"],
            ],
            2n,
            [1n, 1n],
            sharesFor(products(item(parts, 1), item(parts, 2)), root, 900n),
          ],
        ];
        const citySum = openDistricts === 1 ? city : count("city", aggregateCity());
        const librarySum =
          openDistricts === 1 ? librarySecond : count("library", libraryGroups, citySum);
        const fromPart = (i: number, marks: bigint[], id: string) =>
          columns(item(parts, i), marks, id).map(({ alpha, beta }): readonly [bigint, bigint] => [
            alpha,
            beta,
          ]);
        const generated = await openDistrictsFixture({
          code: hk,
          root,
          minimum: openDistricts,
          signers: guardians.map((g) => g.keys.row),
          polynomial: (i) =>
            guardians.reduce((total, g) => total + item(g.coeff, 0) + i * item(g.coeff, 1), 0n),
          east: { tracker: third.id, city: fromPart(2, [1n, 0n], "city") },
          west: {
            tracker: second.id,
            city: fromPart(1, [0n, 1n], "city"),
            library: fromPart(4, [1n, 0n], "library"),
          },
          entries,
          stream,
          sums: [citySum, librarySum],
          report: (kind, statement, projection) =>
            row(
              kind,
              statement,
              projection,
              kind === "ballots-row" ? authority.row : authority.record,
              hk,
            ),
          hash: digest,
          bytes,
          fingerprints,
          note,
        });
        await emitFields([pin, hk, closedPacket, ...generated]);
        process.exit(0);
      }
      if (groupMinimum !== undefined) {
        // Count the same ballots under one or two public groups. Each layout
        // has fresh proofs for its own group index, count rows and witnessed end.
        const jointShares = sharesFor(products(item(parts, 1), item(parts, 2)), root, 900n);
        const cells = [
          ["ward", "voter"],
          ["annex", "voter"],
        ];
        const joint = (openings: Value[], totals = [1n, 1n]) => [[cells, 2n, totals, openings]];
        const packet = (cityRows: Value[]) => {
          const cityCount = count("city", cityRows);
          const libraryCount = count("library", libraryGroups, cityCount);
          const pieces = [
            ...fields,
            ...closes,
            item(parts, 3),
            item(parts, 4),
            ...pairBytes(cityCount),
            ...pairBytes(libraryCount),
            finish(cityCount, libraryCount),
          ];
          return frameElection((i) => Buffer.from(item(pieces, i)), {
            canvass: 37,
            checkpoint: 48,
            end: [38, 40],
            bodies: [39, 41],
            first: [42],
            second: [43],
            counts: [44, 45, 46, 47],
          });
        };
        await emitFields([
          pin,
          hk,
          packet(cityGroups()),
          packet(joint(jointShares)),
          packet(joint(jointShares.slice(0, 1))),
          packet(joint(jointShares, [0n, 1n])),
        ]);
        process.exit(0);
      }
      if (alternate) {
        // 64–73: omit the optional voting fingerprint and rebuild the
        // subsequent roots, signatures and proofs with fresh test nonces.
        fields.push(
          ...closes,
          ...pairBytes(city),
          ...pairBytes(librarySecond),
          finish(city, librarySecond),
        );
        assert.equal(fields.length, 74);
        continue;
      }
      // 37–43: witnessed closes and the two additional West parts.
      fields.push(...closes, item(parts, 3), item(parts, 4));
      const library = count("library", libraryGroups);
      const citySecond = count("city", cityGroups(), library);
      // Keep the second group's original factor, replacing just its proof.
      const [i, factors] = item(e, 0);
      const proof = item(item(w, 0)[1], 0)[1];
      const copied = e.with(0, [i, factors.with(0, [item(factors, 0)[0], proof])]);
      const badProof = count("city", cityGroups(copied), library);
      const badOrder = count("city", cityGroups().toReversed(), library);
      const duplicate = count("city", cityGroups(), city);
      // 44–57: signed entry/body pairs. Each position has its own prefix
      // fingerprint. 58–63: independent final checkpoints, including a
      // stale second fingerprint and two distinct rows for the same contest.
      fields.push(
        ...[city, librarySecond, library, citySecond, badProof, badOrder, duplicate].flatMap(
          pairBytes,
        ),
      );
      fields.push(
        finish(city, librarySecond),
        finish(library, citySecond),
        finish(library, badProof),
        finish(library, badOrder),
        finish(city, library),
        finish(city, duplicate),
      );
      assert.equal(fields.length, 64);
    }
    // 74: refresh only the authorized witness line on the original final
    // note. The checkpoint text and the intake signature stay byte-identical.
    const { text, lines } = readNote(item(fields, 58));
    const previous = item(lines, 1);
    const time = Number(Buffer.from(previous.signature).readBigUInt64BE()) + 1;
    const fresh = makeComposite(text, time, witnessName, witness.row.sign).line;
    assert.deepEqual(fresh.id, previous.id);
    assert.notDeepEqual(fresh.signature, previous.signature);
    fields.push(printNote({ text, lines: lines.with(1, fresh) }));
    assert.equal(fields.length, 75);
  } else if (closed) {
    // West's new ballot is cured. East withdraws. The old West ballot
    // remains void and the middle account has no remote ballot.
    const decisions = [
      decision(handle, [second.id], "rejected", "reason.affidavit"),
      decision(handle, [second.id], "cured", "reason.affidavit"),
      decision(active.handle, [], "not-counted", "reason.withdrawn"),
    ];
    const throughDecisions = (voting: Signed) => [voting, ...decisions];
    const prefix = (voting: Signed) => [...after, ...throughDecisions(voting).map((r) => r.entry)];
    const fullNote = (voting: Signed, canvass: Signed) => note([...prefix(voting), canvass.entry]);
    const voting = close("voting", after, []);
    const canvass = close("canvass", prefix(voting), []);
    const tail = [...throughDecisions(voting), canvass];
    // 37 full checkpoint, 38–42 entries, 43–47 bodies. Fields 0–36 still
    // carry the exact pre-close evidence used by the multi-account test.
    fields.push(fullNote(voting, canvass), ...tail.map((r) => r.entry), ...tail.map((r) => r.body));

    if (mixOpening) {
      const canvassPrefix = openUnit ? [...after, voting.entry] : prefix(voting);
      const end = openUnit ? close("canvass", canvassPrefix, []) : canvass;
      const closedEntries = [...canvassPrefix, end.entry];
      const closedFields = [...fields, end.entry, end.body, note(closedEntries)];
      const closedPacket = frameElection((i) => Buffer.from(item(closedFields, i)), {
        canvass: 50,
        checkpoint: 50,
        end: openUnit ? [38, 48] : [38, 39, 40, 41, 42],
        bodies: openUnit ? [43, 49] : [43, 44, 45, 46, 47],
        counts: [],
      });
      const signers = guardians.map((guardian) => guardian.keys.row);
      const polynomial = (i: bigint) =>
        guardians.reduce((sum, { coeff }) => sum + item(coeff, 0) + i * item(coeff, 1), 0n);
      const { mixRowVectors, signedShuffleChain } = await import("./mix-row-vectors.ts");
      const { openRowVectors } = await import("./open-row-vectors.ts");
      const canvassRoot = treeHash(canvassPrefix);
      const unit = openUnit
        ? digest("mix-unit", hk, "city-mix", ["city"], 0n)
        : Buffer.alloc(32, 3);
      const fromPart = (part: Uint8Array, marks: bigint[], textPart: Uint8Array) => {
        const cells = columns(part, marks).map(({ alpha, beta }): readonly [bigint, bigint] => [
          alpha,
          beta,
        ]);
        if (writeInCase && writeInCase !== "omitted") {
          const text = decode(limits, textPart);
          assert(text.ok);
          const [a, b] = arrayAt(text.value, 4, 0, 0);
          assert(a instanceof Uint8Array && b instanceof Uint8Array);
          cells.push([fromBigEndian(a), fromBigEndian(b)]);
        }
        return cells;
      };
      // East cast at row index 9. West's replacement cast at 10 supersedes row index 7.
      const eastMarks = writeInCase ? [1n, 0n, 0n] : [1n, 0n];
      const westMarks = writeInCase ? [0n, 0n, 1n] : substitutedUnit ? [1n, 0n] : [0n, 1n];
      const eastPart = item(parts, 2);
      const westPart = item(parts, substitutedUnit ? 0 : 1);
      const selected = openUnit
        ? {
            unit,
            trackers: [third.id, second.id],
            rows: [
              fromPart(eastPart, eastMarks, writeInCase === "displaced" ? westPart : eastPart),
              fromPart(westPart, westMarks, writeInCase === "displaced" ? eastPart : westPart),
            ],
          }
        : undefined;
      const fileChain =
        writeInCase === "mix-file" || writeInCase === "mix-reports"
          ? await (
              await import("./mix-file-fixture.ts")
            ).signedMixFileChain(hk, signers, polynomial, canvassRoot, selected)
          : undefined;
      const inlineChain =
        witnessedShuffle && !fileChain
          ? await signedShuffleChain(hk, signers, polynomial, canvassRoot, selected)
          : undefined;
      const chain = fileChain ?? inlineChain;
      const stages = fileChain
        ? fileChain.files.flatMap((stage) => [stage.entry, stage.body].concat(stage.chunks))
        : (inlineChain?.stages ?? mixRowVectors(hk, signers, polynomial, "valid-chain"));
      const stageStream =
        fileChain?.files.flatMap((stage) =>
          [stage.entry, stage.body].concat(stage.chunks, stage.proof),
        ) ?? stages;
      const finalStage = decode(limits, item(stages, 4));
      assert(finalStage.ok);
      const finalStageId = item(arrayAt(finalStage.value), 3);
      assert(finalStageId instanceof Uint8Array);
      const openings = openRowVectors(hk, signers, polynomial, {
        canvassRoot,
        finalStageId,
        unit,
        ...(chain ? { finalRows: chain.finalRows } : {}),
      });
      const mix0 = item(stages, 0),
        mix1 = item(stages, 4);
      const open1 = item(openings, 0),
        open2 = item(openings, 4);
      if (fileChain) {
        for (const stage of fileChain.files) assert.equal(stage.chunks.length, 2);
        assert.equal(openings.length, 8);
        if (writeInCase === "mix-file") {
          await emitFields([
            pin,
            hk,
            closedPacket,
            note([...closedEntries, mix0, mix1, open1, open2]),
            unit,
            ...stageStream,
            ...openings,
            note([...closedEntries, mix0, open1, mix1, open2]),
          ]);
          process.exit(0);
        }
      }
      const plaintextCases: Uint8Array[] = [];
      if (openUnit || openPlaintext) {
        assert(chain);
        const { encodeRows } = await import("./shuffle-transcript-vector.ts");
        const output = encodeRows(chain.finalRows);
        const reports = chain.finalRows.map((cells, i): Value[] => {
          const marks = openUnit ? (i === 0 ? eastMarks : westMarks) : [1n];
          const textName = writeInCase
            ? i === (writeInCase === "displaced" ? 0 : 1) && writeInCase !== "omitted"
              ? "A"
              : ""
            : openUnit
              ? ""
              : item(["B", "C", "A"], i);
          const hasText = writeInCase ? writeInCase !== "omitted" : !openUnit;
          const expected = hasText
            ? [...marks, BigInt(textName ? textName.charCodeAt(0) : 0) * 256n]
            : marks;
          assert.equal(cells.length, expected.length);
          cells.forEach(([a, b], j) =>
            assert.equal(b, (pow(a, jointSecret) * pow(G, item(expected, j))) % P),
          );
          return [
            digest("audit-id", hk, unit, item(output, i)),
            [marks],
            textName === "" ? [] : [[0n, 0n, [textName]]],
          ];
        });
        const ballotsReport = (chunk: bigint, reported: Value[]) =>
          row("ballots-row", [unit, chunk, reported], [unit, chunk], authority.row, hk);
        const b0 = ballotsReport(0n, reports.slice(0, 1)),
          b1 = ballotsReport(1n, reports.slice(1));
        const reportedSuffix = [mix0, mix1, open1, open2, b0.entry, b1.entry];
        const closedStream = [
          ...votingStream,
          ...(openUnit ? [voting, end] : tail).flatMap(pairBytes),
        ];
        const reportsStream = [...stageStream, ...openings, ...pairBytes(b0), ...pairBytes(b1)];
        const countReport = (totals: bigint[], writes: Value[], cert: Value[], prints: Value[]) =>
          row(
            "count-row",
            ["city", "open", totals, writes, cert, prints],
            ["city", "open"],
            authority.record,
            hk,
          );
        if (openUnit) {
          assert(selected);
          const through = [...closedEntries, ...reportedSuffix];
          const group = [
            [
              [["ward", "voter"]],
              2n,
              writeInCase ? [1n, 0n, 1n] : [1n, 1n],
              sharesFor(
                products(item(parts, 1), eastPart, writeInCase ? westMarks : [0n, 1n], eastMarks),
                canvassRoot,
                100n,
              ),
            ],
          ];
          const sum = row(
            "count-row",
            ["city", "sum", group, fingerprints(closedStream)],
            ["city", "sum"],
            authority.record,
            hk,
          );
          const prints = fingerprints([...closedStream, ...reportsStream]);
          // The reports follow the mixed ciphertexts. The homomorphic sum above
          // always uses the actual counted set, including West's replacement.
          const openedTotals = eastMarks.map((n, i) => n + item(westMarks, i));
          const names: Value[] = writeInCase ? [["A", 1n]] : [];
          const good = countReport(openedTotals, [], [], prints),
            bad = countReport([2n, 1n], [], [], prints);
          const withSum = [...closedEntries, sum.entry, ...reportedSuffix];
          const crossPrints = fingerprints([...closedStream, ...pairBytes(sum), ...reportsStream]);
          const cross = countReport(openedTotals, names, [], crossPrints),
            wrong = countReport([2n, 1n], [], [], crossPrints);
          if (writeInCase === "mix-reports") {
            assert(fileChain);
            const missingProof = reportsStream.filter(
              (block) => block !== fileChain.files[0].proof,
            );
            assert.equal(missingProof.length, reportsStream.length - 1);
            const shortPrint = countReport(
              openedTotals,
              names,
              [],
              fingerprints([...closedStream, ...pairBytes(sum), ...missingProof]),
            );
            const changedTotal = countReport(
              openedTotals.with(0, item(openedTotals, 0) + 1n),
              names,
              [],
              crossPrints,
            );
            const signedEnding = (count: Signed) => [
              ...pairBytes(count),
              note([...withSum, count.entry]),
            ];
            const { mixFileEvents } = await import("./mix-file-export.ts");
            const finalEntries = [...withSum, cross.entry];
            await emitFields([
              pin,
              hk,
              closedPacket,
              note(finalEntries),
              unit,
              ...stageStream,
              ...openings,
              ...pairBytes(sum),
              ...pairBytes(b0),
              ...pairBytes(b1),
              ...pairBytes(cross),
              ...signedEnding(shortPrint),
              ...signedEnding(changedTotal),
              ...mixFileEvents(pin, hk, finalEntries, note, authority.record, witness.record),
            ]);
            process.exit(0);
          }
          const wrongPrint = countReport(openedTotals, [], [], [["shake256-48", Buffer.alloc(48)]]);
          if (openReportFaults || openMixerFault) {
            const { openTallyPacket } = await import("./open-export-fixture.ts");
            const { brotliCompressSync, constants } = await import("node:zlib");
            const packet = (mix: Uint8Array[], open: Uint8Array[], firstReport: Signed) => {
              const records = [...mix, ...open, ...pairBytes(firstReport), ...pairBytes(b1)];
              const revisedPrints = fingerprints([...closedStream, ...pairBytes(sum), ...records]);
              const count = countReport(openedTotals, [], [], revisedPrints);
              const entries = [
                ...closedEntries,
                sum.entry,
                item(mix, 0),
                item(mix, 4),
                item(open, 0),
                item(open, 4),
                firstReport.entry,
                b1.entry,
                count.entry,
              ];
              return openTallyPacket(
                closedPacket,
                note(entries),
                mix,
                open,
                [firstReport, b1],
                sum,
                count,
              );
            };
            const packets = [packet(stages, openings, b0)];
            if (openMixerFault) {
              assert(inlineChain);
              const repeated = await inlineChain.repeatMixer();
              const reopened = openRowVectors(hk, signers, polynomial, {
                canvassRoot,
                finalStageId: repeated.finalId,
                unit,
                finalRows: chain.finalRows,
              });
              packets.push(packet(repeated.stages, reopened, b0));
            } else {
              const firstPlaintext = item(reports, 0),
                other = item(reports, 1);
              for (const faulty of [
                firstPlaintext.with(0, item(other, 0)),
                firstPlaintext.with(1, [[0n, 1n]]),
              ])
                packets.push(packet(stages, openings, ballotsReport(0n, [faulty])));
            }
            // Shared signed histories compress together. The capture contains only public wire data.
            const capture = encode({ size: 4 << 20, depth: 1 }, [pin, hk, ...packets]);
            assert(capture.ok);
            const compressed = brotliCompressSync(capture.bytes, {
              params: { [constants.BROTLI_PARAM_QUALITY]: 5 },
            });
            await new Promise<void>((resolve, reject) => {
              process.stdout.write(compressed, (err) => (err ? reject(err) : resolve()));
            });
            process.exit(0);
          }
          if (writeInCase) {
            const { openTallyPacket } = await import("./open-export-fixture.ts");
            const packet = (count: Signed) =>
              openTallyPacket(
                closedPacket,
                note([...withSum, count.entry]),
                stages,
                openings,
                [b0, b1],
                sum,
                count,
              );
            const packets = [packet(cross)];
            if (writeInCase === "good")
              packets.push(packet(countReport(openedTotals, [["B", 1n]], [], crossPrints)));
            await emitFields([pin, hk, ...packets]);
            process.exit(0);
          }
          if (openExport) {
            const { signOpenExports, openTallyPacket } = await import("./open-export-fixture.ts");
            const entries = [...withSum, cross.entry];
            const tallyPacket = openTallyPacket(
              closedPacket,
              note(entries),
              stages,
              openings,
              [b0, b1],
              sum,
              cross,
            );
            await emitFields([pin, hk, tallyPacket]);
            await signOpenExports(hk, entries, note, authority.record, witness.record, emitFields);
            process.exit(0);
          }
          // Fields 0–30 carry the selected ciphertexts, openings and signed reports.
          // Fields 31–35 change placement or totals. At 36–46 the signed sum
          // precedes the shuffle, changing both the open fingerprint and checkpoint.
          await emitFields([
            pin,
            hk,
            closedPacket,
            note([...closedEntries, mix0, mix1, open1, open2]),
            note([...through, good.entry]),
            unit,
            ...selected.trackers,
            chain.original,
            ...stages,
            ...openings,
            ...pairBytes(b0),
            ...pairBytes(b1),
            ...pairBytes(good),
            note([...closedEntries, mix0, mix1, open1, open2, b1.entry, b0.entry, good.entry]),
            note([...closedEntries, mix0, mix1, open1, open2, good.entry, b0.entry, b1.entry]),
            ...pairBytes(bad),
            note([...through, bad.entry]),
            ...pairBytes(sum),
            ...pairBytes(cross),
            note([...withSum, cross.entry]),
            ...pairBytes(wrong),
            note([...withSum, wrong.entry]),
            ...pairBytes(wrongPrint),
            note([...withSum, wrongPrint.entry]),
          ]);
          process.exit(0);
        }
        const last = item(reports, 2),
          middle = item(reports, 1);
        const changed = (updated: Value[]) => pairBytes(ballotsReport(1n, [middle, updated]));
        const beforeCount = [...closedStream, ...reportsStream];
        const goodPrints = [...fingerprints(beforeCount), ["z-unknown", Buffer.from([7])]];
        const writes = [
          ["A", 1n],
          ["B", 1n],
          ["C", 1n],
        ];
        const good = countReport([3n], writes, [], goodPrints);
        // Keep the first 23 fields of --witnessed-shuffle-opening. Six ballots-row
        // pairs and five count-row pairs follow, then the note and pre-count stream.
        plaintextCases.push(
          ...pairBytes(b0),
          ...pairBytes(b1),
          ...changed(last.with(1, [[0n]])),
          ...changed(last.with(2, [[0n, 0n, ["Z"]]])),
          ...changed(last.with(2, [])),
          ...changed(
            last.with(2, [
              [0n, 0n, ["A"]],
              [0n, 1n, ["Z"]],
            ]),
          ),
          ...pairBytes(good),
          ...pairBytes(countReport([2n], writes, [], goodPrints)),
          ...pairBytes(
            countReport(
              [3n],
              [
                ["A", 1n],
                ["B", 1n],
                ["Z", 1n],
              ],
              [],
              goodPrints,
            ),
          ),
          ...pairBytes(countReport([3n], writes, [Buffer.from([1])], goodPrints)),
          ...pairBytes(countReport([3n], writes, [], [["shake256-48", Buffer.alloc(48)]])),
          note([...closedEntries, ...reportedSuffix, good.entry]),
          Buffer.concat(beforeCount),
        );
      }
      // Every order has a valid note over its own tree; refusal must come from the attached rows.
      await emitFields([
        pin,
        hk,
        closedPacket,
        note([...closedEntries, mix0, mix1, open1, open2]),
        note([...closedEntries, mix0, mix1, open2, open1]),
        note([...closedEntries, mix1, mix0, open1, open2]),
        ...stages,
        ...openings,
        ...(chain ? [chain.original] : []),
        ...plaintextCases,
      ]);
      process.exit(0);
    }

    // 48–52: a second version with both fingerprints. Reuse the decisions.
    const v = close("voting", after, fingerprints(votingStream));
    const stream = [...votingStream, ...throughDecisions(v).flatMap(pairBytes)];
    const c = close("canvass", prefix(v), fingerprints(stream));
    fields.push(fullNote(v, c), ...pairBytes(v), ...pairBytes(c));

    // 53–55: an otherwise valid signed record. The canvass fingerprint
    // omits all rows from the voting close onward, yet the root is correct.
    const wrong = close("canvass", prefix(v), fingerprints(votingStream));
    fields.push(fullNote(v, wrong), ...pairBytes(wrong));
    // 56–67: alternate signed entry/body pairs for individual refusal tests.
    const invalid = [
      close("voting", after, [], witness.record, treeHash(after.slice(0, -1))),
      close("voting", after, [], authority.record),
      decision(handle, [second.id], "rejected", "reason.affidavit", witness.row),
      decision(handle, [third.id], "rejected", "reason.affidavit"),
      decision(handle, [], "rejected", "reason.affidavit"),
      decision(handle, [second.id], "rejected", "reason.unknown"),
    ];
    fields.push(...invalid.flatMap(pairBytes));
    assert.equal(fields.length, 68);

    // Witness each malformed layout separately. An earlier note over a
    // different root would mask the intended lifecycle refusal. Every
    // unaffected close is signed over the exact entries that precede it.
    const missingVoting = close("canvass", after, []);
    const reversed = close("voting", [...after, missingVoting.entry], []);
    const early = close("voting", after.slice(0, -1), []);
    const late = [...after.slice(0, -1), early.entry, second.entry];
    const lateCanvass = close("canvass", late, []);
    const trailing = decision(active.handle, [], "accepted", "reason.eligible");
    const endAt = (rows: Signed[]) => {
      const prior = [...after, ...rows.map((r) => r.entry)];
      const end = close("canvass", prior, []);
      return { checkpoint: note([...prior, end.entry]), end };
    };
    const failures = [
      endAt([voting, item(invalid, 3)]), // another handle's tracker
      endAt([voting, item(invalid, 2)]), // witness signed as canvass member
      endAt([item(invalid, 0)]), // incorrect voting root
      endAt([item(invalid, 1)]), // canvass member signed as witness
    ];
    // 68–76 checkpoints in order: missing voting, missing canvass, reversed,
    // late ballot, trailing decision, wrong target, signer, root and quorum.
    fields.push(
      note([...after, missingVoting.entry]),
      note([...after, voting.entry]),
      note([...after, missingVoting.entry, reversed.entry]),
      note([...late, lateCanvass.entry]),
      note([...prefix(voting), canvass.entry, trailing.entry]),
      ...failures.map((f) => f.checkpoint),
    );
    // 77–94 entry/body pairs. The late vote itself remains field 19.
    fields.push(
      ...[
        missingVoting,
        reversed,
        early,
        lateCanvass,
        trailing,
        ...failures.map((f) => f.end),
      ].flatMap(pairBytes),
    );
    assert.equal(fields.length, 95);

    // 95–97: close the same admitted log with no decisions. Under auto,
    // West's new ballot and East's original ballot count. The voided
    // West ballot stays out. 98–101: yes α, yes β, no α, no β.
    const both = endAt([voting]);
    const order = arrayAt(definition, 8, 0, 9).map((option) => item(arrayAt(option), 0));
    assert.deepEqual(order, ["yes", "no"]);
    assert.deepEqual(arrayAt(definition, 9, 0, 4), [["city", ["no", "yes"]]]);
    assert.deepEqual(arrayAt(definition, 9, 1, 4), [["city", ["yes", "no"]]]);
    const aggregate = products(item(parts, 1), item(parts, 2));
    fields.push(both.checkpoint, ...pairBytes(both.end), ...aggregate);
    assert.equal(fields.length, 102);

    if (tally) {
      // Each triple is a signed checkpoint for the complete log, followed
      // by the count entry and its body. No signature from --closed is reused
      // across runs: tally.txt carries its own 102-field election prefix.
      const prior = [...after, voting.entry];
      const root = treeHash(prior);
      const endEntry = decode(limits, both.end.entry);
      assert(endEntry.ok);
      assert.deepEqual(arrayAt(endEntry.value, 5), ["canvass", BigInt(prior.length), root]);
      const closedEntries = [...prior, both.end.entry];
      const closedStream = [...votingStream, ...pairBytes(voting), ...pairBytes(both.end)];
      const prints = fingerprints(closedStream);
      const openings = sharesFor(aggregate, root, 100n);
      const group = (members: Value[] = openings, totals = [1n, 1n]) => [
        [[["ward", "voter"]], 2n, totals, members],
      ];
      const count = (groups: Value[], fingerprintList = prints, signer = authority.record) =>
        row("count-row", ["city", "sum", groups, fingerprintList], ["city", "sum"], signer, hk);
      const packet = (counted: Signed, entries = closedEntries) => [
        note([...entries, counted.entry]),
        ...pairBytes(counted),
      ];

      const good = count(group());
      const [index, factors] = item(openings, 0);
      const [firstFactor] = item(factors, 0);
      const copied = openings.with(0, [index, factors.with(0, [firstFactor, item(factors, 1)[1]])]);
      // Recompute the proof under the wrong root, using fresh public test nonces.
      const wrongRoot = sharesFor(aggregate, treeHash(closedEntries), 200n);
      // Give the repeated contest a distinct id and a correct fingerprint
      // over the extended prefix, so only the count-row cardinality is wrong.
      const repeated = count(group(), fingerprints([...closedStream, ...pairBytes(good)]));
      fields.push(
        ...packet(good), // 102
        ...packet(count(group(openings, [0n, 1n]))), // 105 wrong total
        ...packet(count(group(copied))), // 108 column proof
        ...packet(count(group(wrongRoot))), // 111 proof root
        ...packet(count(group(openings.slice(0, 1)))), // 114 missing guardian
        ...packet(count(group(), prints, witness.record)), // 117 signer
        ...packet(count(group(), fingerprints(votingStream))), // 120 fingerprint
        ...packet(repeated, [...closedEntries, good.entry]), // 123 duplicate contest
        ...packet(count(group(openings.toReversed()))), // 126 share order
        ...packet(count(group(openings, [3n, 0n]))), // 129 column bound
        ...packet(count(group(openings, [2n, 1n]))), // 132 sum bound
      );
      assert.equal(fields.length, 135);

      // 135–139: both active handles withdraw. East reuses 41/46, West is
      // 136/137, canvass 138/139. 140–142: witnessed zero-group count.
      const eastOut = item(decisions, 2);
      const westOut = decision(handle, [], "not-counted", "reason.withdrawn");
      const nobody = endAt([voting, eastOut, westOut]);
      fields.push(nobody.checkpoint, ...pairBytes(westOut), ...pairBytes(nobody.end));
      const tailRows = [voting, eastOut, westOut, nobody.end];
      const empty = count([], fingerprints([...votingStream, ...tailRows.flatMap(pairBytes)]));
      fields.push(...packet(empty, [...after, ...tailRows.map((r) => r.entry)]));
      assert.equal(fields.length, 143);
    }
  }
} else {
  // First 30 fields follow revision.txt. Append the earlier checkpoint,
  // a conflicting checkpoint and the alternate last entry, body and part.
  const fork = ballot(newId, 2n, item(parts, 2), replacement);
  const after = [...before, change.entry, second.entry];
  const diverged = [...before, change.entry, fork.entry];
  fields = [
    ...common,
    note(after),
    lock.body,
    second.body,
    ...after,
    ...bodies,
    ...evidence,
    note(before),
    note(diverged),
    fork.entry,
    fork.body,
    item(parts, 2),
  ];
  assert.equal(fields.length, 35);
  if (revisionRivals) fields.push(note([...before, change.entry]));
  if (displacementCases) {
    const alternate = bytes(["voter-hybrid", key().pk, []]);
    const id = sha256(alternate);
    const rival = reissue(oldId, handle, id);
    const later = reissue(newId, handle, id);
    fields.push(
      alternate,
      rival.body,
      note([...before, rival.entry]),
      later.body,
      note([...after, later.entry]),
    );
  }
}
for (const field of fields) console.log(Buffer.from(field).toString("base64"));
