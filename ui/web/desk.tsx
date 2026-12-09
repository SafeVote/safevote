import {
  batch,
  createEffect,
  createMemo,
  createSignal,
  For,
  Match,
  Show,
  splitProps,
  Switch,
} from "solid-js";
import { render } from "solid-js/web";
import { Button, buttonVariants, type ButtonProps } from "../components/button.tsx";
import { Card, CardContent, CardFooter, CardHeader } from "../components/card.tsx";
import { Input } from "../components/input.tsx";
import type { Checked, Choice, DeskRequest, ReceiptStatus } from "./practice.ts";

const desk = SafeVoteDesk,
  example = SafeVoteExample;
const pages = ["ballot", "receipt", "result"] as const;
const titles = { ballot: "Ballot", receipt: "Receipt", result: "Result" };
type Page = (typeof pages)[number];
type EvidencePage = Exclude<Page, "ballot">;
type Source = "practice" | "import" | "example";
type PublicRequest = DeskRequest<"remote-receipt"> | DeskRequest<"remote-result">;
type Evidence<Op extends PublicRequest[1]> = {
  req: DeskRequest<Op>;
  verified: Checked<Op>;
  source: Source;
};
type Session = Awaited<ReturnType<typeof desk.Practice.create>>;

const messages: Record<string, string> = {
  "election-pin-mismatch":
    "This file belongs to a different election. Check the fingerprint you obtained separately.",
  "inclusion-proof-needed":
    "A proof linking the receipt to the log is missing. Ask an independent archive for a complete copy.",
  "invalid-inclusion-proof":
    "The proof does not lead to the signed record. Keep the receipt and try another copy.",
  "invalid-intake-receipt":
    "The receipt signature could not be verified. Keep the original and request a new copy.",
  "checkpoint-quorum": "The record lacks three valid signatures from distinct witnesses.",
  "result-quorum": "The result lacks three valid signatures from distinct auditors.",
  "invalid-tally-decryption": "The proof failed. The totals in this file cannot be verified.",
  "wrong-evidence": "Choose a SafeVote public file for this screen.",
  "wrong-history": "Choose a SafeVote closing history for this election.",
  "close-required": "This history needs a signed closing record.",
  "inconsistent-history":
    "The history disagrees with the signed records. Keep both files for the election reviewer.",
  oversize: "Choose an evidence file of at most 1 MiB.",
  "invalid-pin": "Enter the 64 hexadecimal characters supplied for this election.",
  "practice-closed":
    "This practice election has ended. Start a new practice election to cast again.",
  "prepare-again": "Prepare and review a new ballot before casting.",
};

const receiptCopy: Record<ReceiptStatus, [string, string]> = {
  "in-snapshot": [
    "Recorded in the open log",
    "The signature is valid and the receipt matches an entry. Check again after the election closes.",
  ],
  "in-close": [
    "Recorded in the closed log",
    "The entry matches your receipt in the final signed record. If you voted again, the count audit checks which ballot counted.",
  ],
  "awaiting-publication": [
    "Awaiting publication",
    "Your receipt is signed. This copy of the log ends before your entry. Keep the receipt and obtain a newer copy.",
  ],
  "outside-close": [
    "Receipt extends beyond the close",
    "The signed closing record ends before the position on your receipt. Keep both records for the election reviewer.",
  ],
  "slot-conflict": [
    "Two records disagree",
    "The signed receipt and the log identify different submissions at the same position. Keep both for the election reviewer.",
  ],
};

async function readJSON(file: File): Promise<unknown> {
  if (file.size > 1048576) throw new Error("oversize");
  return JSON.parse(await file.text());
}

// Only public operations reach the file verifier. A file's own fingerprint is never a trust source.
function publicRequest(data: unknown, page: EvidencePage): PublicRequest {
  if (
    !Array.isArray(data) ||
    data.length !== 4 ||
    data[0] !== "safevote-1" ||
    data[1] !== "remote-" + page ||
    !Array.isArray(data[2]) ||
    data[2].length !== 2 ||
    typeof data[2][0] !== "string" ||
    !/^[0-9a-f]{64}$/.test(data[2][0])
  )
    throw new Error("wrong-evidence");
  return [data[0], data[1], [data[2][0], data[2][1]], data[3]];
}

// Keep mutable signing and ballot material out of the UI. Refresh these flags after failed operations too.
function practiceStatus(session?: Session) {
  if (!session) return;
  return {
    pin: session.trust[0],
    sealed: session.sealed,
    closed: !!session.closed,
    hasReceipt: session.receipts.length > 0,
    prepared: !!session.prepared,
    issued: !!session.lastIssued,
  };
}

function Desk() {
  let session: Session | undefined;
  const [practice, setPractice] = createSignal<ReturnType<typeof practiceStatus>>();
  const [page, setPage] = createSignal<Page>("ballot");
  const [stage, setStage] = createSignal<"mark" | "review" | "challenged">("mark");
  const [selected, setSelected] = createSignal<Choice>();
  const [receipt, setReceipt] = createSignal<Evidence<"remote-receipt">>();
  const [result, setResult] = createSignal<Evidence<"remote-result">>();
  const [pending, setPending] = createSignal<PublicRequest>();
  const [progress, setProgress] = createSignal("");
  const [error, setError] = createSignal("");
  const busy = () => !!progress();

  createEffect(() => {
    document.title = titles[page()] + " · SafeVote";
  });
  const focusHeading = () =>
    queueMicrotask(() => {
      document.querySelector<HTMLElement>("#error-title, #view h1")?.focus();
    });

  function navigate(next: Page) {
    if (busy()) return;
    batch(() => {
      setPage(next);
      setError("");
      setPending(undefined);
    });
    focusHeading();
  }

  async function run(message: string, operation: () => Promise<unknown> | void) {
    if (busy()) return;
    setError("");
    setProgress(message);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await operation();
    } catch (e) {
      const key = e instanceof Error ? e.message : "";
      setError(
        Object.hasOwn(messages, key)
          ? messages[key]
          : "Keep the original evidence. Check the file and try again.",
      );
    } finally {
      batch(() => {
        setPractice(practiceStatus(session));
        setProgress("");
      });
      focusHeading();
    }
  }

  function Action(props: ButtonProps) {
    const [local, rest] = splitProps(props, ["disabled"]);
    return <Button disabled={busy() || local.disabled} {...rest} />;
  }

  function Heading(props: { title: string; description: string }) {
    return (
      <>
        <p class="kicker">
          {page() === "ballot" ? "Reading Room Association" : "Public election evidence"}
        </p>
        <h1 tabindex="-1">{props.title}</h1>
        <p class="lead">{props.description}</p>
      </>
    );
  }

  function resetPractice() {
    session = undefined;
    batch(() => {
      setPractice(undefined);
      setReceipt(undefined);
      setResult(undefined);
      setSelected(undefined);
      setStage("mark");
      navigate("ballot");
    });
  }

  async function showRequest(req: PublicRequest, source: Source) {
    if (req[1] === "remote-receipt") {
      const verified = await desk.evaluate(req);
      if (!Object.hasOwn(receiptCopy, verified.status)) throw new Error("wrong-verifier-response");
      setReceipt({ req, verified, source });
    } else {
      setResult({ req, verified: await desk.evaluate(req), source });
    }
    setPending(undefined);
  }

  async function checkCast() {
    await showRequest(await session!.cast(), "practice");
    batch(() => {
      setSelected(undefined);
      setStage("mark");
      setResult(undefined);
      setPage("receipt");
    });
  }

  function MarkBallot() {
    const prepare = () =>
      run("Preparing your encrypted ballot…", async () => {
        const choice = selected();
        if (!choice) throw new Error("prepare-again");
        session ??= await desk.Practice.create();
        await session.prepare(choice);
        setStage("review");
      });
    return (
      <>
        <Heading
          title="Your ballot"
          description="Try a fictional vote on this device. Nothing is sent to an election office."
        />
        <Show when={stage() === "challenged"}>
          <section class="notice">
            <h2>Preparation checked and discarded</h2>
            <p>The encrypted choice matched your selection. Prepare a fresh ballot to cast.</p>
          </section>
        </Show>
        <fieldset disabled={busy()}>
          <legend>Open the reading room on Sundays?</legend>
          <For each={["yes", "no"] as const}>
            {(choice) => (
              <label class="option">
                <input
                  type="radio"
                  name="choice"
                  value={choice}
                  checked={selected() === choice}
                  onChange={() => setSelected(choice)}
                />
                {choice === "yes" ? "Yes" : "No"}
              </label>
            )}
          </For>
        </fieldset>
        <div class="actions">
          <Action id="review" disabled={!selected()} onClick={prepare}>
            Review selection
          </Action>
        </div>
        <Show when={practice()?.hasReceipt}>
          <p class="help">Casting again replaces your earlier practice ballot.</p>
        </Show>
      </>
    );
  }

  function ReviewBallot() {
    const discard = () => {
      session!.discard();
      setPractice(practiceStatus(session));
      setStage("mark");
      focusHeading();
    };
    const challenge = () =>
      run("Checking the private opening…", async () => {
        await session!.challenge();
        setStage("challenged");
      });
    return (
      <>
        <Heading
          title="Review your ballot"
          description="Check your selection before casting this practice ballot."
        />
        <Card class="gap-3">
          <CardHeader>
            <h2>Open the reading room on Sundays?</h2>
            <strong class="text-lg">{selected() === "yes" ? "Yes" : "No"}</strong>
          </CardHeader>
          <CardFooter>
            <Action onClick={() => run("Recording your practice ballot…", checkCast)}>
              Cast practice ballot
            </Action>
            <Action variant="outline" onClick={discard}>
              Change selection
            </Action>
          </CardFooter>
        </Card>
        <details class="detail">
          <summary>Check and discard this preparation</summary>
          <p>
            This opens the encryption to check your choice. You’ll need to prepare a new ballot to
            cast.
          </p>
          <Action variant="link" class="px-0" onClick={challenge}>
            Check this preparation
          </Action>
        </details>
      </>
    );
  }

  function Ballot() {
    return (
      <Switch fallback={<MarkBallot />}>
        <Match when={practice()?.sealed}>
          <Heading
            title="Practice voting closed"
            description="Voting has ended on this device. Go to Result to finish or check the count."
          />
          <div class="actions">
            <Action onClick={() => navigate("result")}>View result</Action>
            <Action variant="outline" onClick={resetPractice}>
              New practice election
            </Action>
          </div>
        </Match>
        <Match when={stage() === "review" && practice()?.issued && !practice()?.prepared}>
          <Heading
            title="Check your signed receipt"
            description="Your device saved a signed receipt. Check it again to confirm your entry."
          />
          <Action onClick={() => run("Checking your receipt…", checkCast)}>
            Check my signed receipt
          </Action>
        </Match>
        <Match when={stage() === "review" && practice()?.prepared}>
          <ReviewBallot />
        </Match>
      </Switch>
    );
  }

  function FileAction(props: {
    label: string;
    accessibleLabel: string;
    read: (file: File) => Promise<void>;
  }) {
    return (
      <label class={buttonVariants({ variant: "outline", class: "file-button" })}>
        {props.label}
        <input
          type="file"
          accept=".json,application/json"
          aria-label={props.accessibleLabel}
          class="sr-only"
          disabled={busy()}
          onChange={(e) => {
            const file = e.currentTarget.files?.[0];
            e.currentTarget.value = "";
            if (file) void run("Reading evidence on this device…", () => props.read(file));
          }}
        />
      </label>
    );
  }

  function clearEvidence() {
    if (page() === "receipt") setReceipt(undefined);
    else setResult(undefined);
    setPending(undefined);
  }

  function TrustPrompt(props: { req: PublicRequest }) {
    const [input, setInput] = createSignal("");
    const verify = () =>
      run("Checking the fingerprint and evidence…", async () => {
        const pin = input().trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(pin)) throw new Error("invalid-pin");
        if (pin !== props.req[2][0]) throw new Error("election-pin-mismatch");
        await showRequest(props.req, "import");
      });
    return (
      <Card class="mt-5">
        <CardHeader>
          <h2>Identify the election</h2>
          <p>
            Use the fingerprint you obtained separately from the election organizer. Never copy it
            from the file you’re checking.
          </p>
        </CardHeader>
        <CardContent>
          <label for="expected-pin" class="font-semibold">
            Trusted election fingerprint
          </label>
          <Input
            id="expected-pin"
            class="mt-2 font-mono"
            type="text"
            autocomplete="off"
            autocapitalize="off"
            spellcheck={false}
            maxlength={64}
            disabled={busy()}
            value={input()}
            onInput={(e) => setInput(e.currentTarget.value)}
          />
        </CardContent>
        <CardFooter>
          <Action onClick={verify}>Verify this file</Action>
        </CardFooter>
      </Card>
    );
  }

  function EvidenceActions(props: { page: EvidencePage }) {
    const load = async (file: File) => {
      clearEvidence();
      const req = publicRequest(await readJSON(file), props.page);
      if (req[2][0] !== example.trust[0] && req[2][0] !== practice()?.pin) {
        setPending(req);
        return;
      }
      await showRequest(req, "import");
    };
    const checkExample = () =>
      run("Checking public evidence…", async () => {
        clearEvidence();
        const req = publicRequest(
          ["safevote-1", "remote-" + props.page, example.trust, example[props.page]],
          props.page,
        );
        await showRequest(req, "example");
      });
    return (
      <>
        <div class="actions">
          <FileAction
            label={"Import " + props.page}
            accessibleLabel="Import public evidence"
            read={load}
          />
          <Action variant="outline" onClick={checkExample}>
            Check example {props.page}
          </Action>
          <Show when={props.page === "receipt" && practice()?.hasReceipt}>
            <Action
              variant="outline"
              onClick={() =>
                run("Checking your receipt…", async () => {
                  clearEvidence();
                  await showRequest(await session!.currentReceipt(), "practice");
                })
              }
            >
              Check my current receipt
            </Action>
          </Show>
        </div>
        <Show when={pending()} keyed>
          {(req) => <TrustPrompt req={req} />}
        </Show>
      </>
    );
  }

  function VerifiedReceipt(props: { evidence: Evidence<"remote-receipt"> }) {
    const { req, source, verified } = props.evidence;
    const [title, description] = receiptCopy[verified.status];
    const dispute = ["slot-conflict", "outside-close"].includes(verified.status);
    const applyHistory = async (history: unknown) => {
      const checked = await desk.updateReceipt(req, history);
      if (!Object.hasOwn(receiptCopy, checked.verified.status))
        throw new Error("wrong-verifier-response");
      setReceipt({ ...checked, source });
    };
    return (
      <>
        <Card class={dispute ? "notice" : "receipt-card"}>
          <CardHeader>
            <h2>{title}</h2>
            <p>{description}</p>
          </CardHeader>
          <CardContent class="grid gap-2 text-sm text-muted-foreground">
            <p>Log position {verified.position} · Positions start at zero.</p>
            <Show when={source === "practice"}>
              <p>
                Save the election fingerprint separately to check this receipt after closing the
                app.
              </p>
            </Show>
          </CardContent>
          <CardFooter>
            <Action
              onClick={() => run("Preparing your receipt file…", () => desk.saveEvidence(req))}
            >
              Save receipt
            </Action>
            <Show when={source === "practice" && !practice()?.sealed}>
              <Action variant="outline" onClick={() => navigate("ballot")}>
                Cast a replacement
              </Action>
            </Show>
          </CardFooter>
        </Card>
        <Show
          when={verified.status === "in-snapshot" || verified.status === "awaiting-publication"}
        >
          <div class="actions">
            <FileAction
              label="Add closing history"
              accessibleLabel="Add closing history"
              read={async (file) => applyHistory(await readJSON(file))}
            />
            <Show when={practice()?.closed && practice()?.pin === verified.electionPin}>
              <Action
                variant="outline"
                onClick={() =>
                  run("Checking this receipt against the close…", () =>
                    applyHistory(session!.closingHistory()),
                  )
                }
              >
                Check against this close
              </Action>
            </Show>
          </div>
        </Show>
      </>
    );
  }

  function Receipt() {
    return (
      <>
        <Heading
          title="Check a receipt"
          description="Find a signed entry in the election log without revealing the vote."
        />
        <Show when={receipt()} keyed>
          {(evidence) => <VerifiedReceipt evidence={evidence} />}
        </Show>
        <EvidenceActions page="receipt" />
      </>
    );
  }

  function Result() {
    const close = () =>
      run("Reconciling ballots and checking the count…", async () => {
        clearEvidence();
        await showRequest(await session!.close(), "practice");
      });
    const saveHistory = () =>
      run("Preparing the closing history…", async () => {
        const history = session!.closingHistory();
        await desk.evaluate(history);
        await desk.saveEvidence(history);
      });
    return (
      <>
        <Heading
          title="Election result"
          description="Check the witnesses’ signatures and the proof that the encrypted total was read correctly."
        />
        <Show when={result()} keyed>
          {({ verified, source }) => (
            <Card class="receipt-card">
              <CardHeader>
                <h2>Witnessed count</h2>
              </CardHeader>
              <CardContent>
                <div class="score">
                  <div>
                    Yes<strong>{verified.yes}</strong>
                  </div>
                  <div>
                    No<strong>{verified.no}</strong>
                  </div>
                </div>
                <p>
                  {verified.turnout} effective ballot{verified.turnout === 1 ? "" : "s"}. The audit
                  witnesses attest that replacements were handled correctly.
                </p>
                <Show when={source === "practice"}>
                  <p class="help">Your device simulated all witnesses for this practice count.</p>
                </Show>
              </CardContent>
            </Card>
          )}
        </Show>
        <Show when={practice() && !practice()?.closed}>
          <Card class="mt-5">
            <CardHeader>
              <h2>Finish your practice count</h2>
              <p>Closing ends voting on this device and creates a result you can check.</p>
            </CardHeader>
            <CardFooter>
              <Action onClick={close}>Close and check result</Action>
            </CardFooter>
          </Card>
        </Show>
        <Show when={practice()?.closed}>
          <div class="actions">
            <Show when={result()?.source === "practice"}>
              <Action variant="outline" onClick={saveHistory}>
                Save closing history
              </Action>
            </Show>
            <Action
              variant="outline"
              onClick={() =>
                run("Checking the closed count…", async () => {
                  clearEvidence();
                  await showRequest(session!.closed!.request, "practice");
                })
              }
            >
              Check my practice result
            </Action>
          </div>
        </Show>
        <EvidenceActions page="result" />
      </>
    );
  }

  function ElectionDetails() {
    const details = createMemo(() => {
      if (pending()) return { name: "Awaiting identification" };
      if (page() === "ballot" && !practice()) return { name: "On-device practice" };
      const shown = page() === "receipt" ? receipt() : page() === "result" ? result() : undefined;
      const pin = shown?.verified.electionPin ?? practice()?.pin ?? String(example.trust[0]);
      const name =
        pin === example.trust[0]
          ? "Bundled research example"
          : pin === practice()?.pin
            ? "Your on-device practice"
            : "Imported binary election";
      return { name, pin };
    });
    return (
      <aside aria-label="Election details">
        <h2>Election details</h2>
        <dl>
          <dt>Election</dt>
          <dd>{details().name}</dd>
          <dt>If you vote again</dt>
          <dd>Your latest authorized ballot counts</dd>
          <dt>Verifier</dt>
          <dd>{desk.nativeKind() === "web" ? "Local web verifier" : "Local Lean 4 verifier"}</dd>
        </dl>
        <Show when={details().pin} keyed>
          {(pin) => (
            <details class="detail">
              <summary>Election fingerprint</summary>
              <code>{pin}</code>
            </details>
          )}
        </Show>
      </aside>
    );
  }

  return (
    <>
      <nav aria-label="Voting desk">
        <For each={pages}>
          {(p) => (
            <Action
              variant="ghost"
              data-page={p}
              aria-current={page() === p ? "page" : undefined}
              onClick={() => navigate(p)}
            >
              {titles[p]}
            </Action>
          )}
        </For>
      </nav>
      <p id="live" class="live" role="status" aria-live="polite">
        {progress()}
      </p>
      <main id="view" tabindex="-1" aria-busy={busy() || undefined}>
        <div class="layout">
          <section class="min-w-0">
            <Show when={error()}>
              {(message) => (
                <section class="notice" role="alert">
                  <h2 id="error-title" tabindex="-1">
                    Verification incomplete
                  </h2>
                  <p>{message()}</p>
                </section>
              )}
            </Show>
            <Switch>
              <Match when={page() === "ballot"}>
                <Ballot />
              </Match>
              <Match when={page() === "receipt"}>
                <Receipt />
              </Match>
              <Match when={page() === "result"}>
                <Result />
              </Match>
            </Switch>
          </section>
          <ElectionDetails />
        </div>
      </main>
    </>
  );
}

render(Desk, document.getElementById("desk")!);
