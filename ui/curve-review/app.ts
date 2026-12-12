// Local terminal host. The session owns mark validation, work scheduling and verification.
import { createInterface } from "node:readline";
import { referenceBallots } from "./ballots.ts";
import { createNativeCurveReview } from "./native.ts";
import { createCurveReviewSession, type CurveContest, type CurveReviewSession } from "./session.ts";
import {
  goodbye,
  invalidInput,
  readIntent,
  render,
  welcome,
  type BallotName,
  type Screen,
} from "./view.ts";

export const demoBallot: readonly CurveContest[] = [
  { id: "reading-room", width: 2, limit: 1 },
  { id: "library-project", width: 3, limit: 1 },
];

export function terminal(
  ballot: BallotName,
  session: CurveReviewSession,
  write: (text: string) => void,
): { input(line: string): boolean; endInput(): Promise<number>; close(): void } {
  let screen: Screen = "contest";
  let index = 0;
  let editing = false;
  let closed = false;
  let generation = 0;
  let progress = -1;
  let lastCheck = Promise.resolve(0);

  function show() {
    write(render(ballot, screen, index, session.state(), editing));
  }

  write(welcome);
  show();
  const unsubscribe = session.subscribe((state) => {
    if (!closed && screen === "checking" && progress !== state.verified) {
      progress = state.verified;
      show();
    }
  });
  function close() {
    if (closed) return;
    closed = true;
    generation++;
    unsubscribe();
    session.dispose();
    write(goodbye);
  }
  async function check() {
    screen = "checking";
    progress = session.state().verified;
    show();
    const attempt = ++generation;
    let next: Screen;
    try {
      const result = await session.review();
      next =
        result.status === "verified"
          ? "verified"
          : result.status === "failed"
            ? "failed"
            : "summary";
    } catch {
      next = "failed";
    }
    if (attempt === generation && !closed) {
      screen = next;
      show();
      return next === "failed" ? 1 : 0;
    }
    return 0;
  }
  function input(line: string): boolean {
    if (closed) return false;
    const intent = readIntent(line);
    if (intent.kind === "exit") {
      close();
      return false;
    }
    if (intent.kind === "help") {
      show();
      return true;
    }
    if (screen === "checking" && intent.kind === "cancel") {
      generation++;
      screen = "summary";
      session.cancelReview();
    } else if (screen === "contest" && (intent.kind === "choose" || intent.kind === "skip")) {
      const contest = session.state().contests[index];
      if (!contest || (intent.kind === "choose" && intent.number > contest.width)) {
        write(invalidInput(screen));
        return true;
      }
      const marks = Array.from({ length: contest.width }, (_, i) =>
        Number(intent.kind === "choose" && i + 1 === intent.number),
      );
      session.edit(index, marks);
      session.leave(index);
      if (editing || index + 1 === session.state().total) screen = "summary";
      else index++;
      editing = false;
    } else if (screen === "contest" && intent.kind === "back" && (editing || index > 0)) {
      session.leave(index);
      if (editing) screen = "summary";
      else index--;
      editing = false;
    } else if (
      (screen === "verified" || screen === "failed" || screen === "contest") &&
      intent.kind === "review"
    ) {
      if (screen === "contest") session.leave(index);
      screen = "summary";
      editing = false;
    } else if (
      (screen === "summary" || screen === "verified") &&
      intent.kind === "change" &&
      intent.number <= session.state().total
    ) {
      index = intent.number - 1;
      editing = true;
      screen = "contest";
    } else if ((screen === "summary" || screen === "failed") && intent.kind === "check") {
      lastCheck = check();
      return true;
    } else {
      write(invalidInput(screen));
      return true;
    }
    show();
    return true;
  }
  return { input, endInput: () => lastCheck, close };
}

async function main() {
  const args = process.argv.slice(2);
  const ballot = args[0] ?? "demo";
  if (args.length > 1 || (ballot !== "demo" && ballot !== "typical" && ballot !== "longest")) {
    process.stderr.write("Usage: node ui/curve-review/app.ts [demo|typical|longest]\n");
    process.exitCode = 2;
    return;
  }
  const host = createNativeCurveReview();
  try {
    await host.ready;
    const contests = ballot === "demo" ? demoBallot : referenceBallots[ballot];
    const session = createCurveReviewSession(contests, "on-leave", host);
    const ui = terminal(ballot, session, (text) => process.stdout.write(text + "\n"));
    const lines = createInterface({ input: process.stdin, output: process.stdout, historySize: 0 });
    lines.on("SIGINT", () => {
      ui.close();
      lines.close();
    });
    try {
      for await (const line of lines) if (!ui.input(line)) return;
      process.exitCode = await ui.endInput();
    } finally {
      lines.close();
      ui.close();
    }
  } finally {
    await host.close();
  }
}

if (import.meta.main) {
  try {
    await main();
  } catch {
    process.stderr.write(
      "Could not start or finish the local ballot check. Build the native review driver and try again.\n",
    );
    process.exitCode = 1;
  }
}
