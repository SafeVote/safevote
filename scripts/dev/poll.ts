// One local synthetic election. Keep private test files away from both
// origins and expose no device-signing route. Signers retire with the CLI.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { RecordingStore } from "../../remote/format2/coordinator.ts";
import type { Head, Pins } from "../../remote/format2/recording.ts";
import type { TestRoll } from "../../remote/format2/enrollment.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import type { CreateStore } from "./election.ts";
import { electionService } from "../../remote/format2/service.ts";
import { startVoterServer } from "../../remote/format2/voter-server.ts";
import { bindLifecycle } from "../../remote/organizer/lifecycle.ts";
import type { ManageFormat2 } from "../../remote/organizer/format2.ts";
import { privateAssignment } from "./assignment.ts";
import { signFile } from "./file-signer.ts";
import { voterAssets } from "./voter-assets.ts";

interface Options {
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
  prompt: (text: string) => Promise<string>;
  install: (grant: ManageFormat2 | undefined) => void;
}

// An organizer request can retain a grant while its body is arriving.
// Retire every callback from this binding before releasing its store.
function management(authorize: ManageFormat2) {
  let live = true;
  const pending = new Set<Promise<unknown>>();
  function guard<A extends unknown[], T>(call: (...args: A) => Promise<T>) {
    return async (...args: A) => {
      if (!live) throw Error("stale-head");
      const work = call(...args);
      pending.add(work);
      try {
        return await work;
      } finally {
        pending.delete(work);
      }
    };
  }
  const grant: ManageFormat2 = async (...args) => {
    if (!live) return undefined;
    const current = await authorize(...args);
    if (!current || !live) return undefined;
    const review = current.review;
    if (review) current.review = { ...review, head: guard(() => review.head()) };
    if (current.role === "registrar") current.port = { replace: guard(current.port.replace) };
    else {
      current.port = { finish: guard(current.port.finish) };
      if (current.report) current.report = guard(current.report);
    }
    return current;
  };
  return {
    grant,
    async drain() {
      live = false;
      await Promise.allSettled(pending);
    },
  };
}

export async function runPoll(options: Options): Promise<void> {
  const { issuer, registrar, operator, title, question, election, roll, id, prompt, install } =
    options;
  const { pins, history, operators, primary, second, replacement } = election;
  const folder = resolve("build", "reviews", id, "private");
  mkdirSync(folder, { mode: 0o700 });
  const paths = new Set<string>();
  function assignment(name: string, bytes: () => Buffer) {
    const path = join(folder, name + ".json");
    if (!paths.has(name)) {
      writeFileSync(path, bytes(), { mode: 0o600, flag: "wx" });
      paths.add(name);
    }
    console.log(name + " assignment " + path);
  }

  const assets = voterAssets(fileURLToPath(new URL("../../build/format2-voter/", import.meta.url)));
  let port = 0;
  let retained: (Head & { frozen: boolean }) | undefined;
  for (;;) {
    const store = port ? await options.reopen(pins) : await options.createStore(pins, history);
    try {
      const witness = async (note: Buffer) => operators.witness(note);
      const recovered = port
        ? await store.recoverPoll(
            history,
            election.reissue,
            replacement.credential,
            witness,
            retained,
          )
        : undefined;
      const service = electionService(store, witness);
      let changed = recovered?.replacement?.result.history;
      let closed = recovered?.frozen ?? false;
      let freezing = 0;
      const grant = await bindLifecycle({
        issuer,
        pins,
        title,
        question,
        head: service.voter.head,
        registrar: {
          reference: registrar,
          ...(recovered?.replacement && { completed: recovered.replacement }),
          body: election.reissue,
          credential: replacement.credential,
          async replace(head, body, credential) {
            const result = await service.registrar.replace(head, body, credential);
            changed = Buffer.from(result.history);
            return result;
          },
        },
        operator: {
          reference: operator,
          async finish(head) {
            // A failed finalization can still leave a durable freeze. Stop
            // signing before it commits, even if the closing journal needs a retry.
            freezing++;
            try {
              await store.freeze(head);
              closed = true;
            } finally {
              freezing--;
            }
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
      const binding = management(grant);
      try {
        install(binding.grant);
        if (port) console.log("Poll reopened " + site.origin);
        else {
          port = Number(new URL(site.origin).port);
          console.log("Voter site " + site.origin);
          console.log(
            "Keep assignment files private. Keep the voting page visible and compare the signing request digest before approving.",
          );
          console.log(
            "Reload the two organizer dashboards to review a key replacement or close voting. Save the final record before quitting.",
          );
          assignment("Primary", () =>
            privateAssignment(pins, primary.handle, { ...primary, history }),
          );
        }
        for (;;) {
          const command = await prompt(
            "Enter primary, second or replacement followed by a request file path to sign. Enter second or replacement alone for that assignment, restart to reopen the poll, or quit to retire all devices.",
          );
          if (command === "quit") return;
          if (command === "restart") break;
          if (closed) {
            console.log("Voting has closed. Save the record on the closing dashboard.");
            continue;
          }
          if (command === "second") {
            assignment("Second", () =>
              privateAssignment(pins, second.handle, { ...second, history }),
            );
            continue;
          }
          if (command === "replacement") {
            const evidence = changed;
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

          function allowed() {
            return (
              !closed &&
              freezing === 0 &&
              (name === "second" || (name === "primary" ? !changed : !!changed))
            );
          }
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
        await Promise.all([binding.drain(), site.close()]);
      }
      // Pin the last drained checkpoint across the storage handoff.
      const { size, root } = await store.head();
      retained = { size, root, frozen: closed };
    } finally {
      store.close();
    }
  }
}
