// One local voter uses the enrolled device. The assigned organizer controls finalization.
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { TestAuthorities } from "../../remote/format2/authorities.ts";
import type { TestRoll } from "../../remote/format2/enrollment.ts";
import { openCountPacket } from "../../remote/format2/open-operator.ts";
import { rehearseSignedOpenSums } from "../../remote/format2/open-sum.ts";
import { rehearseOpenUnit } from "../../remote/format2/open-unit.ts";
import { closeOpenElection } from "../../remote/format2/operator.ts";
import { proposeOpenRecording, type Recording } from "../../remote/format2/recording.ts";
import { openTallyService } from "../../remote/format2/service.ts";
import type { PublicElection } from "../../remote/format2/setup.ts";
import { openTallyStore } from "../../remote/format2/store.ts";
import type { OpenCountJob } from "../../remote/organizer/open-count-port.ts";
import type { SavedReceipt } from "../../ui/receipt/saved.ts";
import { createOpenCountJob } from "./open-count.ts";
import { openVoter } from "./open-voter.ts";

interface Walkthrough {
  readonly election: PublicElection;
  readonly roll: TestRoll;
  readonly authorities: TestAuthorities;
  readonly question: string;
  readonly id: string;
  readonly prompt: (message: string) => Promise<string>;
  readonly install: (job: OpenCountJob | undefined) => void;
  readonly signal?: AbortSignal;
}

const answers = ["Blank", "Yes", "No"] as const;

async function choose(prompt: Walkthrough["prompt"]): Promise<0 | 1 | 2> {
  for (;;) {
    const value = (await prompt("Choose Yes, No, or Blank.")).trim().toLowerCase();
    if (value === "yes") return 1;
    if (value === "no") return 2;
    if (value === "blank") return 0;
  }
}

export async function runOpenElection({
  election,
  roll,
  authorities,
  question,
  id,
  prompt,
  install,
  signal,
}: Walkthrough): Promise<void> {
  if (!/^[0-9a-f]{32}$/.test(id)) throw Error("invalid-review-id");
  const folder = join("build", "reviews", id);
  const save = (name: string, bytes: Buffer | string) =>
    writeFile(join(folder, name), bytes, { flag: "wx", mode: 0o600 });
  const { pins, history, primary, operators } = election;
  signal?.throwIfAborted();
  console.log(question);
  const choice = await choose(prompt);
  signal?.throwIfAborted();
  const ballot = await openVoter(pins, history, primary, choice, async (message, tracker) => {
    console.log(question);
    console.log("Your selection: " + answers[choice]);
    console.log("Ballot tracker: " + tracker);
    if ((await prompt("Type sign to cast this ballot.")) !== "sign") throw Error("cancelled");
    signal?.throwIfAborted();
    return roll.primary.sign(message);
  });

  signal?.throwIfAborted();
  const database = join(folder, "open-intake.sqlite");
  const store = await openTallyStore(database, pins, history);
  let recorded: Recording;
  try {
    const { voter } = openTallyService(store, async (checkpoint) => {
      signal?.throwIfAborted();
      return operators.witness(checkpoint);
    });
    const head = await voter.head();
    if (!head.history.equals(history)) throw Error("stale-head");
    const proposed = await proposeOpenRecording(pins, head.history, ballot.packet);
    if (proposed.tracker !== ballot.tracker) throw Error("receipt-mismatch");
    signal?.throwIfAborted();
    recorded = await voter.cast(head, ballot.packet);
    if (recorded.tracker !== ballot.tracker || recorded.revision !== proposed.revision)
      throw Error("receipt-mismatch");
  } finally {
    store.close();
  }
  const receipt: SavedReceipt = {
    pin: pins.definition,
    code: pins.election,
    tracker: recorded.tracker,
    revision: recorded.revision,
  };
  await save("recorded.sva", recorded.history);
  await save("receipt.json", JSON.stringify(receipt));
  console.log("Witnessed ballot receipt saved in " + join(folder, "receipt.json"));

  signal?.throwIfAborted();
  const reopened = await openTallyStore(database, pins);
  let frozen: Buffer;
  try {
    const saved = await reopened.head();
    if (
      saved.root !== recorded.root ||
      saved.size !== recorded.position + 1 ||
      !saved.history.equals(recorded.history)
    )
      throw Error("stale-head");
    frozen = (await reopened.freeze(saved)).history;
  } finally {
    reopened.close();
  }
  const closed = await closeOpenElection(pins, frozen, operators);
  signal?.throwIfAborted();
  const sums = await rehearseSignedOpenSums(pins, closed, operators);
  signal?.throwIfAborted();
  const unit = await rehearseOpenUnit(pins, closed, sums, authorities);
  signal?.throwIfAborted();
  const job = await createOpenCountJob(pins, openCountPacket(closed, sums, [unit]), operators);
  signal?.throwIfAborted();
  let downloaded = false;
  const assigned: OpenCountJob = {
    scope: job.scope,
    finish: () => {
      signal?.throwIfAborted();
      return job.finish();
    },
    get archive() {
      const archive = job.archive;
      if (!archive) return undefined;
      return {
        report: archive.report,
        file() {
          signal?.throwIfAborted();
          const bytes = archive.file();
          downloaded = true;
          return bytes;
        },
      };
    },
  };
  try {
    install(assigned);
    console.log("Definition: " + pins.definition);
    console.log("Election: " + pins.election);
    console.log("Prepared prefix SHA-256: " + job.scope.prefix);
    console.log("Reload the organizer dashboard to review the count under these pins.");
    for (;;) {
      await prompt(
        "After confirming and downloading the count in the organizer dashboard, press Enter here.",
      );
      signal?.throwIfAborted();
      if (job.archive && downloaded) {
        await save("final.svu", job.archive.file());
        console.log("Verified count saved in " + join(folder, "final.svu"));
        return;
      }
      console.log(
        job.archive
          ? "The verified count is ready to download."
          : "The count is waiting for organizer confirmation.",
      );
    }
  } finally {
    install(undefined);
  }
}
