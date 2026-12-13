// One local synthetic election. Keep private test files away from both
// origins and expose no device-signing route. Signers retire with the CLI.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { Head } from "../../remote/format2/recording.ts";
import type { TestRoll } from "../../remote/format2/enrollment.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import { openPollRecording, type PollBackend } from "./poll-recording.ts";
import { electionService } from "../../remote/format2/service.ts";
import { startVoterServer } from "../../remote/format2/voter-server.ts";
import { openPollRoles, type RetainedRoles } from "./poll-roles.ts";
import { handover } from "../../remote/organizer/handover.ts";
import { roleCommand, roleTerminal, roleMessage } from "./role-terminal.ts";
import { management } from "../../remote/organizer/management.ts";
import type { PollDirectory, PollBinding } from "../../remote/organizer/approval-store.ts";
import type { PlatformPlan } from "./platform-plan.ts";
import { openPlatformClaims } from "../../remote/organizer/platform-claim.ts";
import { bindLifecycle, bindPlatformLifecycle } from "../../remote/organizer/lifecycle.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import { assignmentFiles, privateAssignment } from "./assignment.ts";
import { deviceGate } from "./device-gate.ts";
import { signFile } from "./file-signer.ts";
import { voterAssets } from "./voter-assets.ts";
import { voterInvitation } from "../../ui/i18n/voter.ts";

interface Options {
  openDirectory: () => PollDirectory & { close(): void };
  approved: PollBinding["scope"];
  issuer: string;
  registrar: string;
  operator: string;
  title: string;
  question: string;
  election: PublicElection;
  platform?: PlatformPlan;
  backend: PollBackend;
  roll: TestRoll;
  secondVoter: "local" | "external" | "paired";
  id: string;
  recent: (reference: string) => boolean;
  prompt: (text: string) => Promise<string>;
  install: (grant: ManageFormat2 | undefined) => void;
}

// Let both origins release their in-flight requests before closing storage.
async function drainAll(tasks: Promise<unknown>[]): Promise<void> {
  const results = await Promise.allSettled(tasks);
  if (results.some((result) => result.status === "rejected")) throw Error("poll-drain");
}

export async function runPoll(options: Options): Promise<void> {
  const { issuer, registrar, operator, title, question, election, roll, id, prompt, install } =
    options;
  const { pins, history, operators, primary, second, replacement } = election;
  const { approved, platform } = options;
  if (approved.code !== pins.election || approved.definition !== pins.definition)
    throw Error("approval-mismatch");
  const roles: PollBinding = {
    id,
    issuer,
    registrar,
    operator,
    scope: { ...approved },
    // A platform plan pins the unsigned intent across role changes. Its
    // amendment only exists after the registrar confirms the request.
    body: platform?.binding ?? Buffer.from(election.reissue),
    credential: Buffer.from(platform?.evidence.credential ?? replacement.credential),
  };
  const folder = resolve("build", "reviews", id, "private");
  mkdirSync(folder, { mode: 0o700 });
  const issue = assignmentFiles(folder);
  function assignment(name: "Primary" | "Second" | "Replacement", create: () => Buffer) {
    const { path, code } = issue(name, create);
    console.log(name + " assignment " + path);
    console.log(name + " assignment code " + code);
  }
  function primaryAssignment() {
    assignment("Primary", () => privateAssignment(pins, primary.handle, { ...primary, history }));
  }

  const assets = voterAssets(fileURLToPath(new URL("../../build/format2-voter/", import.meta.url)));
  const claims = platform
    ? openPlatformClaims(resolve(folder, "platform-claims.sqlite"), true)
    : undefined;
  try {
    if (claims && platform) claims.advanceHead(pins.election, null, platform.permit.head);
    await supervise();
  } finally {
    claims?.close();
  }

  async function supervise() {
    let port = 0;
    let retained: (Head & { frozen: boolean }) | undefined;
    let prior: "create" | RetainedRoles = "create";
    for (;;) {
      const session = openPollRoles(folder, options.openDirectory, roles, prior);
      try {
        const { access, bound, directory } = session;
        if (prior === "create") console.log("Role checkpoint ID " + session.id);
        const change = handover(access, directory, roles, options.recent, roleTerminal(prompt));
        for (const role of ["registrar", "operator"] as const)
          if (!bound.active(role)) console.log("Access remains revoked for " + role + ".");
        const recording = await openPollRecording(
          folder,
          pins,
          history,
          options.backend,
          !!port,
          election.votingKeyDigest,
          election.canvassKeyDigest,
          election.checkpointKeys,
        );
        try {
          const { store, witness } = recording;
          if (!port) console.log("Reservation journal ID " + recording.reservationId);
          const signed = platform?.signed();
          // Before signing, no replacement may match the recorder's index.
          const recovered = port
            ? await store.recoverPoll(
                history,
                signed ?? roles.body,
                roles.credential,
                witness,
                retained,
              )
            : undefined;
          const service = electionService(store, witness);
          const devices = deviceGate(recovered);
          if (platform && recovered?.replacement && !signed) throw Error("unexpected-replacement");
          const config: Parameters<typeof bindPlatformLifecycle>[0] = {
            issuer,
            pins,
            title,
            question,
            head: service.voter.head,
            registrar: {
              reference: bound.registrar,
              replace: (head, body, credential) =>
                devices.replace(() => service.registrar.replace(head, body, credential)),
            },
            operator: {
              reference: bound.operator,
              async finish(head) {
                // A failed finalization can still leave a durable freeze. Stop
                // signing before it commits, even if the closing journal needs a retry.
                await devices.freeze(() => store.freeze(head));
                return recording.finish(head, operators);
              },
            },
          };
          const grant =
            platform && claims
              ? await bindPlatformLifecycle(
                  config,
                  {
                    claims,
                    permit: platform.permit,
                    evidence: platform.evidence,
                    statement: platform.statement,
                    async sign(reserved) {
                      const current = await service.voter.head();
                      const expected = platform.permit.head;
                      if (
                        !bound.active("registrar") ||
                        !devices.allowed("primary") ||
                        current.size !== expected.size ||
                        current.root !== expected.root
                      )
                        throw Error("stale-head");
                      return platform.sign(reserved);
                    },
                  },
                  recovered?.replacement && signed
                    ? { ...recovered.replacement, body: signed }
                    : undefined,
                )
              : await bindLifecycle({
                  ...config,
                  registrar: {
                    ...config.registrar,
                    ...(recovered?.replacement && { completed: recovered.replacement }),
                    body: roles.body,
                    credential: roles.credential,
                  },
                });
          const site = await startVoterServer({
            pins,
            voter: service.voter,
            assets,
            port,
          });
          const binding = management(
            grant,
            (role) => bound.active(role),
            () => bound.serial(),
          );
          try {
            install(binding.grant);
            if (port) console.log("Poll reopened " + site.origin);
            else {
              port = Number(new URL(site.origin).port);
              console.log("Voter site " + site.origin);
              console.log(voterInvitation("en", site.origin));
              console.log(voterInvitation("es", site.origin));
              console.log(
                "Reload the two organizer dashboards to review a key replacement or close voting. Save the final record before quitting.",
              );
              primaryAssignment();
            }
            for (;;) {
              const command = await prompt(
                (options.secondVoter === "local"
                  ? "Enter primary, second or replacement"
                  : "Enter primary or replacement") +
                  " followed by a request file path to sign. Enter a device name alone for its assignment and code, restart to reopen the poll, revoke registrar or revoke operator to remove access, assign registrar or assign operator to fill a vacancy, or quit to retire local devices.",
              );
              if (command === "quit") return;
              if (command === "restart") break;
              const request = roleCommand(command);
              if (request) {
                const result = await change(request.action, request.role);
                console.log(roleMessage(result, request.role));
                if (result === "assigned") break;
                continue;
              }
              if (devices.uncertain()) {
                console.log(
                  "Signing paused. Enter restart to check the saved election before signing again.",
                );
                continue;
              }
              if (devices.closed()) {
                console.log("Voting has closed. Save the record on the closing dashboard.");
                continue;
              }
              if (command === "primary") {
                if (devices.allowed("primary")) primaryAssignment();
                else console.log("That device is not active.");
                continue;
              }
              if (command === "second") {
                if (options.secondVoter === "paired") {
                  console.log("The second voter received their assignment on their own device.");
                  continue;
                }
                assignment("Second", () =>
                  privateAssignment(pins, second.handle, { ...second, history }),
                );
                continue;
              }
              if (command === "replacement") {
                const evidence = devices.replacement();
                if (!evidence) {
                  console.log("Waiting for the registrar to replace the primary key.");
                  continue;
                }
                assignment("Replacement", () =>
                  privateAssignment(
                    pins,
                    primary.handle,
                    { credential: Buffer.from(roles.credential), history: evidence },
                    { credential: primary.credential, history },
                  ),
                );
                continue;
              }
              const [, name, path] = /^(primary|second|replacement) (.+)$/.exec(command) ?? [];
              if (!path || (name !== "primary" && name !== "second" && name !== "replacement")) {
                console.log("Use a device name and the path to the downloaded request file.");
                continue;
              }

              if (name === "replacement" && platform) {
                console.log("The replacement voter signs with their passkey.");
                continue;
              }
              if (name === "second" && options.secondVoter !== "local") {
                console.log("The second voter signs on their own device.");
                continue;
              }
              const allowed = () => devices.allowed(name);
              if (!allowed()) {
                console.log("That device is not active.");
                continue;
              }
              try {
                const output = await signFile(
                  path,
                  folder,
                  async (message) => {
                    if (!allowed()) throw Error("device-unavailable");
                    const signature = await roll[name].sign(message);
                    if (!allowed()) throw Error("device-unavailable");
                    return signature;
                  },
                  prompt,
                );
                console.log("Signature file " + output);
              } catch (error) {
                if (
                  !(error instanceof Error) ||
                  !["declined", "invalid-request-file", "signing-failed"].includes(error.message)
                )
                  throw error;
                console.log("No signature file issued. Check the request and the selected device.");
              }
            }
          } finally {
            install(undefined);
            await drainAll([binding.drain(), site.close()]);
          }
          // Retain both observations only after the old callbacks have drained.
          prior = session.retain();
          const { size, root } = await store.head();
          retained = { size, root, frozen: devices.closed() };
        } finally {
          recording.close();
        }
      } finally {
        session.close();
      }
    }
  }
}
