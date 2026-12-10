// One local synthetic election. Keep private test files away from both
// origins and expose no device-signing route. Signers retire with the CLI.
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { TestRoll } from "../../remote/format2/enrollment.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import { openRecordingStore } from "../../remote/format2/store.ts";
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
  roll: TestRoll;
  id: string;
  prompt: (text: string) => Promise<string>;
  install: (grant: ManageFormat2 | undefined) => void;
}
export async function runPoll(options: Options): Promise<void> {
  const { issuer, registrar, operator, title, question, election, roll, id, prompt, install } =
    options;
  const { pins, history, operators, primary, second, replacement } = election;
  const folder = resolve("build", "reviews", id, "private");
  mkdirSync(folder, { mode: 0o700 });
  const store = await openRecordingStore(join(folder, "test.sqlite"), pins, history);
  try {
    const service = electionService(store, async (note) => operators.witness(note));
    let changed: Buffer | undefined;
    let closed = false;
    const grant = await bindLifecycle({
      issuer,
      pins,
      title,
      question,
      head: service.voter.head,
      registrar: {
        reference: registrar,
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
          const result = await service.operator.finish(head, operators, "rehearsal");
          closed = true;
          return result;
        },
      },
    });
    const site = await startVoterServer({
      pins,
      voter: service.voter,
      assets: voterAssets(fileURLToPath(new URL("../../build/format2-voter/", import.meta.url))),
    });
    try {
      install(grant);
      const paths = new Set<string>();
      function assignment(name: string, bytes: () => Buffer) {
        const path = join(folder, name + ".json");
        if (!paths.has(name)) {
          writeFileSync(path, bytes(), { mode: 0o600, flag: "wx" });
          paths.add(name);
        }
        console.log(name + " assignment " + path);
      }
      console.log("Voter site " + site.origin);
      console.log(
        "Keep assignment files private. Keep the voting page visible and compare the signing request digest before approving.",
      );
      console.log(
        "Reload the two organizer dashboards to review a key replacement or close voting. Save the final record before quitting.",
      );
      assignment("Primary", () => privateAssignment(pins, primary.handle, { ...primary, history }));

      for (;;) {
        const command = await prompt(
          "Enter primary, second or replacement followed by a request file path to sign. Enter second or replacement alone for that assignment, or quit to retire all devices.",
        );
        if (command === "quit") return;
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
          return !closed && (name === "second" || (name === "primary" ? !changed : !!changed));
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
              return roll[name].sign(message);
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
      await site.close();
    }
  } finally {
    store.close();
  }
}
