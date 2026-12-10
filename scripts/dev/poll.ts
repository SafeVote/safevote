// One local synthetic election. Keep private test files away from both
// origins and expose no device-signing route. Signers retire with the CLI.
import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import type { TestRoll } from "../../remote/format2/enrollment.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import type { CreateStore } from "./election.ts";
import { openPrefix } from "../../remote/format2/prefix.ts";
import { withRetention } from "../../remote/format2/retained-store.ts";
import { electionService } from "../../remote/format2/service.ts";
import { startVoterServer } from "../../remote/format2/voter-server.ts";
import { openAccessCheckpoint } from "../../remote/organizer/access-checkpoint.ts";
import { handover } from "../../remote/organizer/handover.ts";
import { bindPollAccess } from "../../remote/organizer/poll-access.ts";
import { roleCommand, roleTerminal, roleMessage } from "./role-terminal.ts";
import { management, pollAccess } from "../../remote/organizer/management.ts";
import type { PollDirectory, PollBinding } from "../../remote/organizer/approval-store.ts";
import { bindLifecycle } from "../../remote/organizer/lifecycle.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import { assignmentFiles, privateAssignment } from "./assignment.ts";
import { deviceGate } from "./device-gate.ts";
import { signFile } from "./file-signer.ts";
import { voterAssets } from "./voter-assets.ts";

interface Options {
  openDirectory: () => PollDirectory & { close(): void };
  approved: PollBinding["scope"];
  issuer: string;
  registrar: string;
  operator: string;
  title: string;
  question: string;
  election: PublicElection;
  createStore: CreateStore;
  reopen: (pins: Pins) => Promise<RecordingStore>;
  roll: TestRoll;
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
  const { approved } = options;
  if (approved.code !== pins.election || approved.definition !== pins.definition)
    throw Error("approval-mismatch");
  const roles: PollBinding = {
    id,
    issuer,
    registrar,
    operator,
    scope: { ...approved },
    body: Buffer.from(election.reissue),
    credential: Buffer.from(replacement.credential),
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
  // A separate private copy survives closing and reopening the approval
  // journal. This rehearsal keeps both stores on the same machine.
  const checkpoint = openAccessCheckpoint(join(folder, "access.sqlite"), true);
  try {
    checkpoint.initialize(roles);
    await supervise(pollAccess(checkpoint));
  } finally {
    checkpoint.close();
  }

  // A restart may only reopen the original copy. In particular, never seed
  // a missing retained history from the database that it is meant to check.
  async function openRecording(restart: boolean) {
    const path = join(folder, "prefix.sqlite");
    const prefix = await openPrefix(path, pins, restart ? undefined : history);
    try {
      const primaryStore = restart
        ? await options.reopen(pins)
        : await options.createStore(pins, history);
      return {
        store: withRetention(primaryStore, pins, prefix),
        close: () => {
          try {
            primaryStore.close();
          } finally {
            prefix.close();
          }
        },
      };
    } catch (error) {
      prefix.close();
      throw error;
    }
  }

  async function supervise(access: ReturnType<typeof pollAccess>) {
    let port = 0;
    let retained: (Head & { frozen: boolean }) | undefined;
    for (;;) {
      const directory = options.openDirectory();
      try {
        if (!port) directory.bindPoll(roles);
        const bound = bindPollAccess(access, directory, roles);
        const change = handover(access, directory, roles, options.recent, roleTerminal(prompt));
        for (const role of ["registrar", "operator"] as const)
          if (!bound.active(role)) console.log("Access remains revoked for " + role + ".");
        const { store, close } = await openRecording(!!port);
        try {
          const witness = async (note: Buffer) => operators.witness(note);
          const recovered = port
            ? await store.recoverPoll(history, roles.body, roles.credential, witness, retained)
            : undefined;
          const service = electionService(store, witness);
          const devices = deviceGate(recovered);
          const grant = await bindLifecycle({
            issuer,
            pins,
            title,
            question,
            head: service.voter.head,
            registrar: {
              reference: bound.registrar,
              ...(recovered?.replacement && { completed: recovered.replacement }),
              body: roles.body,
              credential: roles.credential,
              replace: (head, body, credential) =>
                devices.replace(() => service.registrar.replace(head, body, credential)),
            },
            operator: {
              reference: bound.operator,
              async finish(head) {
                // A failed finalization can still leave a durable freeze. Stop
                // signing before it commits, even if the closing journal needs a retry.
                await devices.freeze(() => store.freeze(head));
                return service.operator.finish(head, operators, "rehearsal");
              },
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
              console.log(
                "Keep assignment files private. Enter the assignment code from this terminal on the voting page. Keep the page visible and compare the signing request digest before approving.",
              );
              console.log(
                "Reload the two organizer dashboards to review a key replacement or close voting. Save the final record before quitting.",
              );
              primaryAssignment();
            }
            for (;;) {
              const command = await prompt(
                "Enter primary, second or replacement followed by a request file path to sign. Enter a device name alone for its assignment and code, restart to reopen the poll, revoke registrar or revoke operator to remove access, assign registrar or assign operator to fill a vacancy, or quit to retire all devices.",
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
                    { credential: replacement.credential, history: evidence },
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
          // Pin the last drained checkpoint across the storage handoff.
          const { size, root } = await store.head();
          retained = { size, root, frozen: devices.closed() };
        } finally {
          close();
        }
      } finally {
        directory.close();
      }
    }
  }
}
