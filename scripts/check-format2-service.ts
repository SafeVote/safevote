// Inspect the hosted runtime imports without creating a deployment bundle.
// Type-only references disappear. The poll host supplies a writer pool, signer
// ports and role assignment. The test device adapter forks an isolated signer.
import { build } from "esbuild";

const entries = [
  "scripts/dev/serve-device.ts",
  "scripts/dev/check-device.ts",
  "clients/typescript/safevote.ts",
  "remote/format2/authorities.ts",
  "remote/format2/device-child.ts",
  "remote/format2/device-retained-child.ts",
  "remote/format2/prefix.ts",
  "scripts/poll-archive.ts",
  "scripts/dev/poll-recording.ts",
  "scripts/dev/poll-roles.ts",
  "scripts/dev/replay-poll.ts",
  "scripts/dev/acknowledge-recording.ts",
  "deploy/postgres/acknowledge-recording.ts",
  "scripts/dev/repair-clock.ts",
  "deploy/postgres/repair-clock.ts",
  "remote/format2/retained-store.ts",
  "remote/format2/setup.ts",
  "remote/format2/proposal.ts",
  "remote/format2/voter-server.ts",
  "remote/format2/open-operator.ts",
  "remote/format2/open-sum.ts",
  "remote/format2/open-unit.ts",
  "remote/organizer/server.ts",
  "remote/organizer/approval-store.ts",
  "remote/organizer/access-checkpoint.ts",
  "remote/organizer/access-withdrawal.ts",
  "remote/organizer/format2.ts",
  "remote/organizer/assignments.ts",
  "remote/organizer/management.ts",
  "remote/organizer/poll-access.ts",
  "remote/organizer/recent-accounts.ts",
  "remote/organizer/handover.ts",
  "remote/organizer/lifecycle.ts",
  "remote/organizer/review.ts",
  "remote/organizer/proposal.ts",
  "deploy/postgres/format2.ts",
  "deploy/postgres/poll-store.ts",
  "deploy/postgres/replay-poll.ts",
  "remote/format2/service.ts",
  "remote/format2/routes.ts",
];
const replay = "remote/format2/guarded-replay.ts";
const snapshot = "remote/format2/primary-snapshot.ts";
const stopped = "remote/format2/stopped-sqlite.ts";
const reservation = "remote/format2/sqlite-custody.ts";
const ledger = "remote/format2/sqlite-close-custody.ts";
const custodyImports = [
  "node:crypto",
  "node:fs",
  "node:sqlite",
  "node:url",
  "remote/sqlite.ts",
  "remote/format2/reservation-custody.ts",
];
const ballotProfile = "remote/format2/ballot-profile.ts";
const schedule = "remote/format2/schedule.ts";
const coordinator = "remote/format2/coordinator.ts";
const recording = "remote/format2/recording.ts";
const recordingAttempt = "remote/format2/recording-attempt.ts";
const finalize = "remote/format2/finalize.ts";
const countStream = "remote/format2/count-stream.ts";
const close = "remote/format2/close.ts";
const sum = "remote/format2/sum.ts";
const operator = "remote/format2/operator.ts";
const fields = "remote/fields.ts";
const accountPackages = [
  "better-auth",
  "better-auth/db/migration",
  "better-auth/node",
  "@better-auth/passkey",
];
const succession = "remote/organizer/succession.ts";
const allowed = new Map<string, readonly string[]>([
  [
    "scripts/dev/serve-device.ts",
    [
      "remote/format2/device-check.ts",
      "remote/format2/device-store.ts",
      "remote/format2/device-server.ts",
    ],
  ],
  ["scripts/dev/check-device.ts", ["node:http", "node:net", "remote/format2/device-check.ts"]],
  ["remote/format2/device-server.ts", ["node:http"]],
  ["remote/format2/device-check.ts", ["node:child_process", "node:url", fields]],
  [
    "remote/format2/device-store.ts",
    [
      "node:crypto",
      "node:fs",
      "node:path",
      "remote/private-folder.ts",
      "remote/sqlite.ts",
      "remote/format2/count-signer-checkpoint.ts",
      "remote/format2/device-check.ts",
    ],
  ],
  ["remote/format2/authorities.ts", ["remote/format2/checkpoint.ts", "remote/format2/signing.ts"]],
  [
    "remote/format2/device-child.ts",
    [
      "remote/format2/enrollment-proof.ts",
      "remote/format2/checkpoint.ts",
      "remote/format2/composite.ts",
    ],
  ],
  [
    "remote/format2/device-retained-child.ts",
    [
      "remote/format2/device-child.ts",
      "remote/format2/device-location.ts",
      "remote/format2/device-envelope.ts",
      "remote/format2/device-unlock.ts",
      "remote/format2/device-vault.ts",
      "remote/format2/restart-approval.ts",
    ],
  ],
  ["remote/format2/restart-approval.ts", ["node:crypto"]],
  ["remote/format2/device-envelope.ts", ["node:crypto", "remote/format2/checkpoint.ts"]],
  [
    "remote/format2/device-vault.ts",
    [
      "node:crypto",
      "node:fs",
      "node:path",
      "remote/format2/count-signer-checkpoint.ts",
      "remote/private-folder.ts",
    ],
  ],
  [
    "remote/format2/device-unlock.ts",
    ["node:fs", "node:fs/promises", "node:path", "node:crypto", "remote/private-folder.ts"],
  ],
  ["remote/private-folder.ts", ["node:fs", "node:fs/promises", "node:path"]],
  [
    "remote/format2/signing.ts",
    ["node:crypto", "remote/format2/checkpoint.ts", "remote/format2/composite.ts"],
  ],
  [
    "remote/format2/checkpoint.ts",
    ["node:crypto", "remote/format2/checkpoint-ports.ts", "remote/format2/composite.ts"],
  ],
  ["remote/format2/composite.ts", ["node:crypto", "node:child_process", "node:url"]],
  [
    "remote/format2/setup.ts",
    [
      "node:crypto",
      "remote/format2/enrollment-proof.ts",
      "remote/format2/checkpoint-ports.ts",
      recording,
      fields,
      schedule,
      ballotProfile,
    ],
  ],
  ["remote/format2/roster.ts", ["node:crypto"]],
  ["remote/format2/roster-approval.ts", [recording]],
  [
    "remote/format2/proposal.ts",
    [
      "node:crypto",
      "remote/organizer/review-port.ts",
      "remote/format2/enrollment.ts",
      "remote/format2/roster.ts",
    ],
  ],
  [
    "remote/format2/enrollment.ts",
    [
      "node:crypto",
      "remote/format2/setup.ts",
      "remote/format2/device.ts",
      "remote/format2/enrollment-proof.ts",
    ],
  ],
  ["remote/format2/device-location.ts", []],
  ["remote/format2/device.ts", ["node:child_process", "remote/format2/device-location.ts"]],
  ["remote/format2/enrollment-proof.ts", ["node:crypto", recording]],
  ["remote/format2/checkpoint-ports.ts", ["node:crypto", recording]],
  ["remote/format2/voter-server.ts", ["node:http", "remote/format2/routes.ts"]],
  [
    "remote/organizer/server.ts",
    [
      "node:http",
      "node:https",
      "node:net",
      "node:fs",
      "node:path",
      "node:crypto",
      "remote/organizer/review-port.ts",
      "remote/organizer/open-count-port.ts",
      "remote/organizer/format2.ts",
      "remote/organizer/identity.ts",
    ],
  ],
  ["remote/organizer/open-count-port.ts", [fields, "clients/typescript/open-tally-response.ts"]],
  [
    "remote/organizer/identity.ts",
    ["node:sqlite", "node:crypto", "node:stream/consumers", ...accountPackages],
  ],
  [
    "remote/organizer/approval-store.ts",
    ["node:fs", "node:sqlite", "remote/sqlite.ts", succession, "remote/format2/roster-approval.ts"],
  ],
  [
    "remote/organizer/access-checkpoint.ts",
    [
      "node:fs",
      "node:sqlite",
      "node:util",
      "remote/sqlite.ts",
      "remote/organizer/approval-store.ts",
      "remote/organizer/access-withdrawal.ts",
      succession,
    ],
  ],
  [
    "remote/organizer/access-withdrawal.ts",
    ["node:crypto", "remote/format2/count-signer-checkpoint.ts"],
  ],
  ["remote/sqlite.ts", []],
  [
    "remote/organizer/format2.ts",
    ["remote/format2/routes.ts", "remote/organizer/operation-port.ts"],
  ],
  ["remote/organizer/operation-port.ts", []],
  ["remote/organizer/assignments.ts", []],
  [succession, [fields]],
  ["remote/organizer/management.ts", [succession]],
  ["remote/organizer/poll-access.ts", []],
  ["remote/organizer/handover.ts", [succession]],
  ["remote/organizer/recent-accounts.ts", [succession]],
  [
    "remote/organizer/lifecycle.ts",
    [
      recording,
      "remote/organizer/assignments.ts",
      "remote/organizer/platform-replacement.ts",
      "remote/organizer/review-port.ts",
    ],
  ],
  [
    "remote/organizer/platform-replacement.ts",
    ["node:crypto", "remote/format2/count-signer-checkpoint.ts", recording],
  ],
  [schedule, [fields]],
  [ballotProfile, []],
  ["remote/organizer/review-port.ts", [schedule, ballotProfile]],
  ["remote/organizer/review.ts", ["remote/organizer/review-port.ts", ballotProfile]],
  [
    "remote/organizer/proposal.ts",
    ["remote/organizer/review.ts", "remote/organizer/review-port.ts"],
  ],
  [
    "deploy/postgres/format2.ts",
    [
      coordinator,
      "deploy/postgres/poll-config.ts",
      "remote/format2/reservation-custody.ts",
      "remote/format2/recover-ack.ts",
      "remote/format2/recover-clock.ts",
      "remote/format2/custody-dispatch.ts",
      "remote/format2/close-custody.ts",
      recording,
    ],
  ],
  [
    "deploy/postgres/poll-store.ts",
    [
      "pg",
      "deploy/postgres/poll-config.ts",
      "deploy/postgres/format2.ts",
      "deploy/postgres/replay.ts",
    ],
  ],
  ["deploy/postgres/replay.ts", [replay, "deploy/postgres/recovery-snapshot.ts"]],
  ["deploy/postgres/recovery-snapshot.ts", [snapshot, "deploy/postgres/format2.ts"]],
  [snapshot, [recording]],
  [
    replay,
    [
      "node:crypto",
      "node:fs",
      "node:path",
      "node:sqlite",
      "remote/format2/close-custody.ts",
      finalize,
      "remote/format2/prefix.ts",
      snapshot,
      "remote/format2/reservation-custody.ts",
      ledger,
      reservation,
      stopped,
    ],
  ],
  ["remote/format2/sqlite-snapshot.ts", ["node:sqlite", stopped, "remote/sqlite.ts", snapshot]],
  [
    "remote/format2/sqlite-replay.ts",
    [
      "node:path",
      "node:sqlite",
      "remote/sqlite.ts",
      "remote/format2/close-custody.ts",
      replay,
      "remote/format2/sqlite-snapshot.ts",
      stopped,
    ],
  ],
  ["scripts/replay-poll.ts", []],
  ["scripts/stopped-poll.ts", ["node:fs", "node:path", "remote/private-folder.ts", stopped]],
  [
    "scripts/acknowledge-recording.ts",
    ["scripts/stopped-poll.ts", "remote/format2/prefix.ts", reservation],
  ],
  [
    "scripts/repair-clock.ts",
    [
      "node:path",
      "remote/format2/admission-files.ts",
      "scripts/stopped-poll.ts",
      "scripts/read-bounded-file.ts",
      "remote/format2/prefix.ts",
      "remote/format2/prefix-delta.ts",
      reservation,
    ],
  ],
  ["scripts/dev/repair-clock.ts", ["scripts/repair-clock.ts", "remote/format2/store.ts"]],
  [
    "deploy/postgres/repair-clock.ts",
    ["scripts/repair-clock.ts", "deploy/postgres/format2.ts", "deploy/postgres/poll-store.ts"],
  ],
  [
    "remote/format2/recover-clock.ts",
    [
      "node:crypto",
      "remote/format2/custody-dispatch.ts",
      "remote/format2/reservation-custody.ts",
      recording,
    ],
  ],
  [
    "scripts/dev/acknowledge-recording.ts",
    ["scripts/acknowledge-recording.ts", "remote/format2/store.ts"],
  ],
  [
    "deploy/postgres/acknowledge-recording.ts",
    [
      "scripts/acknowledge-recording.ts",
      "deploy/postgres/format2.ts",
      "deploy/postgres/poll-store.ts",
    ],
  ],
  [
    "remote/format2/store.ts",
    [
      "node:crypto",
      "node:sqlite",
      "node:fs",
      "node:url",
      "remote/sqlite.ts",
      "remote/format2/custody-dispatch.ts",
      "remote/format2/close-custody.ts",
      "remote/format2/reservation-custody.ts",
      "remote/format2/sqlite-snapshot.ts",
      "remote/format2/recover-ack.ts",
      "remote/format2/recover-clock.ts",
      recording,
      coordinator,
    ],
  ],
  [
    "remote/format2/recover-ack.ts",
    ["remote/format2/custody-dispatch.ts", "remote/format2/reservation-custody.ts", recording],
  ],
  ["scripts/dev/replay-poll.ts", ["scripts/replay-poll.ts", "remote/format2/sqlite-replay.ts"]],
  [
    "scripts/poll-archive.ts",
    ["scripts/read-bounded-file.ts", "remote/format2/prefix.ts", "remote/format2/poll-archive.ts"],
  ],
  ["scripts/read-bounded-file.ts", ["node:fs"]],
  ["remote/format2/poll-archive.ts", ["node:crypto", recording]],
  ["deploy/postgres/replay-poll.ts", ["deploy/postgres/poll-store.ts", "scripts/replay-poll.ts"]],
  ["deploy/postgres/poll-config.ts", ["node:fs", "node:path"]],
  ["remote/format2/service.ts", []],
  ["remote/format2/routes.ts", [fields]],
  ["remote/format2/prefix-delta.ts", []],
  [
    "remote/format2/prefix.ts",
    [
      "node:crypto",
      "node:fs",
      "node:sqlite",
      "remote/format2/prefix-delta.ts",
      stopped,
      "remote/sqlite.ts",
      recording,
    ],
  ],
  [stopped, ["node:fs", "node:url"]],
  [
    "scripts/dev/poll-roles.ts",
    [
      "node:path",
      "remote/organizer/access-checkpoint.ts",
      "remote/organizer/management.ts",
      "remote/organizer/poll-access.ts",
    ],
  ],
  [
    "scripts/dev/poll-recording.ts",
    [
      "node:fs",
      "node:path",
      "remote/format2/prefix.ts",
      "remote/format2/retained-store.ts",
      "remote/format2/count-signer-checkpoint.ts",
      "remote/format2/voting-signer.ts",
      "remote/format2/canvass-signer.ts",
      "remote/format2/witness-signer.ts",
      "remote/format2/admission-signer.ts",
      reservation,
      ledger,
    ],
  ],
  [
    "remote/format2/count-signer-checkpoint.ts",
    ["node:fs", "node:sqlite", "node:url", "remote/sqlite.ts"],
  ],
  ["remote/format2/admission-files.ts", ["node:fs", "node:path"]],
  [
    "remote/format2/admission-signer.ts",
    [
      "node:crypto",
      "node:fs",
      "remote/format2/admission-files.ts",
      "remote/format2/checkpoint-ports.ts",
      "remote/format2/count-signer-checkpoint.ts",
      "remote/format2/custody-dispatch.ts",
      recording,
      "remote/format2/reservation-custody.ts",
      "remote/format2/witness-signer.ts",
      "remote/format2/witness-store.ts",
    ],
  ],
  [
    "remote/format2/witness-signer.ts",
    [
      "node:crypto",
      "remote/format2/checkpoint-ports.ts",
      close,
      "remote/format2/close-custody.ts",
      finalize,
      recording,
      "remote/format2/reservation-custody.ts",
      "remote/format2/witness-store.ts",
    ],
  ],
  [
    "remote/format2/witness-store.ts",
    ["node:crypto", "remote/sqlite.ts", "remote/format2/count-signer-checkpoint.ts"],
  ],
  ["remote/format2/voting-signer.ts", ["remote/format2/close-signer.ts"]],
  ["remote/format2/canvass-signer.ts", ["remote/format2/close-signer.ts"]],
  [
    "remote/format2/close-signer.ts",
    [
      "node:crypto",
      "remote/sqlite.ts",
      "remote/format2/reservation-custody.ts",
      "remote/format2/count-signer-checkpoint.ts",
      "remote/format2/close-custody.ts",
      close,
      finalize,
      recording,
    ],
  ],
  [reservation, custodyImports],
  [ledger, [...custodyImports, "remote/format2/close-custody.ts"]],
  ["remote/format2/retained-store.ts", [recording]],
  [
    coordinator,
    [
      "remote/format2/custody-dispatch.ts",
      "remote/format2/recorder-close.ts",
      "remote/format2/retained-store.ts",
      finalize,
      recording,
    ],
  ],
  [
    "remote/format2/custody-dispatch.ts",
    ["node:crypto", "remote/format2/reservation-custody.ts", recording],
  ],
  ["remote/format2/reservation-custody.ts", []],
  [
    "remote/format2/recorder-close.ts",
    [
      "remote/format2/count-signer-client.ts",
      "node:crypto",
      "remote/format2/close-custody.ts",
      "remote/format2/close-dispatch.ts",
      finalize,
      recording,
      "remote/format2/reservation-custody.ts",
    ],
  ],
  [
    "remote/format2/close-dispatch.ts",
    [
      "node:crypto",
      "remote/format2/close-custody.ts",
      "remote/format2/reservation-custody.ts",
      finalize,
      recording,
    ],
  ],
  ["remote/format2/close-custody.ts", ["remote/format2/reservation-custody.ts"]],
  ["remote/format2/count-signer-client.ts", []],
  [finalize, [close, countStream, recording, sum]],
  [operator, [close, recording, sum]],
  [
    "remote/format2/open-operator.ts",
    [
      "node:crypto",
      "node:url",
      "clients/typescript/safevote.ts",
      "clients/typescript/open-tally-response.ts",
      operator,
      recording,
    ],
  ],
  ["remote/format2/open-sum.ts", [close, operator, recording, sum]],
  ["remote/format2/open-unit.ts", ["node:crypto", "remote/format2/open-operator.ts", recording]],
  [countStream, ["node:child_process", "node:url", recording]],
  [close, [recording]],
  [sum, [fields, recording]],
  [recording, [fields, "node:child_process", "node:crypto", "node:url", recordingAttempt]],
  [recordingAttempt, ["node:child_process"]],
  [fields, []],
]);

const { metafile } = await build({
  entryPoints: entries,
  platform: "node",
  format: "esm",
  target: "node24",
  bundle: true,
  packages: "external",
  outdir: "build/format2-service-check",
  write: false,
  metafile: true,
  logOverride: {
    "unsupported-dynamic-import": "error",
    "unsupported-require-call": "error",
    "indirect-require": "error",
  },
});
for (const [file, input] of Object.entries(metafile.inputs)) {
  // The shared Node client runs the Lean CLI. Check its transitive graph too,
  // so a helper cannot bring the research shuffle into this voting boundary.
  if (file.startsWith("clients/typescript/")) {
    for (const dep of input.imports) {
      if (
        dep.kind !== "import-statement" ||
        !(dep.external ? dep.path.startsWith("node:") : dep.path.startsWith("clients/typescript/"))
      )
        throw Error("Unexpected shared client import: " + file + " -> " + dep.path);
    }
    continue;
  }
  const imports = allowed.get(file);
  if (!imports) throw Error("Unexpected Format 2 service module: " + file);
  for (const dep of input.imports) {
    if (
      dep.kind !== "import-statement" ||
      !imports.includes(dep.path) ||
      Boolean(dep.external) !==
        (dep.path.startsWith("node:") || dep.path === "pg" || accountPackages.includes(dep.path))
    ) {
      throw Error("Unexpected Format 2 service import: " + file + " -> " + dep.path);
    }
  }
}
console.log(
  "Checked the hosted Format 2 service, organizer accounts, role routes, PostgreSQL runtime imports and the shared Node client.",
);
