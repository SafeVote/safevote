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
import { i18n } from "../i18n/desk.ts";
import type { Checked, Choice, DeskRequest, ReceiptStatus } from "./practice.ts";

const desk = SafeVoteDesk,
  example = SafeVoteExample;
const pages = ["ballot", "receipt", "result"] as const;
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

const { t, lookup } = i18n;
const titles = {
  ballot: "nav.ballot",
  receipt: "nav.receipt",
  result: "nav.result",
} as const satisfies Record<Page, string>;
const receiptCopy = {
  "in-snapshot": ["receipt.in-snapshot.title", "receipt.in-snapshot.description"],
  "in-close": ["receipt.in-close.title", "receipt.in-close.description"],
  "awaiting-publication": [
    "receipt.awaiting-publication.title",
    "receipt.awaiting-publication.description",
  ],
  "outside-close": ["receipt.outside-close.title", "receipt.outside-close.description"],
  "slot-conflict": ["receipt.slot-conflict.title", "receipt.slot-conflict.description"],
} as const satisfies Record<ReceiptStatus, readonly [string, string]>;
const choiceLabel = (choice: Choice): string => t(choice === "yes" ? "ballot.yes" : "ballot.no");
const tabClass =
  "rounded-none px-1 py-3 text-muted-foreground hover:bg-transparent hover:text-primary aria-[current=page]:text-primary";
const noticeCard =
  "my-4 rounded-lg border-warning/50 border-s-4 border-s-warning bg-warning-surface";
const receiptCard = "border-t-4 border-t-primary";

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
type Status = {
  pin: string;
  sealed: boolean;
  closed: boolean;
  hasReceipt: boolean;
  prepared: boolean;
  issued: boolean;
};
function practiceStatus(session?: Session): Status | undefined {
  if (!session) return undefined;
  return {
    pin: session.trust[0],
    sealed: session.sealed,
    closed: !!session.closed,
    hasReceipt: session.receipts.length > 0,
    prepared: !!session.prepared,
    issued: !!session.lastIssued,
  };
}

function focusHeading(): void {
  queueMicrotask(() => {
    document.querySelector<HTMLElement>("#error-title, #view h1")?.focus();
  });
}

function Desk() {
  let session: Session | undefined;
  const [practice, setPractice] = createSignal<Status>();
  // A screen that needs the practice election is only reachable once one exists.
  const active = (): Session => {
    if (!session) throw new Error("practice-missing");
    return session;
  };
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
    document.title = t("title.page", { title: t(titles[page()]) });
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

  type Operation = () => Promise<unknown> | void;
  // Event handlers start work without awaiting it. Failures surface in the error notice.
  const run = (message: string, operation: Operation): void => {
    void attempt(message, operation);
  };
  async function attempt(message: string, operation: Operation) {
    if (busy()) return;
    setError("");
    setProgress(message);
    try {
      await new Promise((resolve) => setTimeout(resolve, 0));
      await operation();
    } catch (e) {
      const key = e instanceof Error ? e.message : "";
      setError(lookup("error." + key) ?? t("error.fallback"));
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
        <p class="kicker">{t(page() === "ballot" ? "kicker.ballot" : "kicker.evidence")}</p>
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
    await showRequest(await active().cast(), "practice");
    batch(() => {
      setSelected(undefined);
      setStage("mark");
      setResult(undefined);
      setPage("receipt");
    });
  }

  const discard = () => {
    active().discard();
    setPractice(practiceStatus(session));
    setStage("mark");
    focusHeading();
  };

  function MarkBallot() {
    const prepare = () =>
      run(t("progress.prepare"), async () => {
        const choice = selected();
        if (!choice) throw new Error("prepare-again");
        session ??= await desk.Practice.create();
        await session.prepare(choice);
        setStage("review");
      });
    return (
      <>
        <Heading title={t("mark.title")} description={t("mark.description")} />
        <Show when={stage() === "challenged"}>
          <section class="notice">
            <h2>{t("mark.challenged.title")}</h2>
            <p>{t("mark.challenged.body")}</p>
          </section>
        </Show>
        <fieldset disabled={busy()}>
          <legend>{t("ballot.question")}</legend>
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
                {choiceLabel(choice)}
              </label>
            )}
          </For>
        </fieldset>
        <div class="actions">
          <Action id="review" disabled={!selected()} onClick={prepare}>
            {t("mark.review")}
          </Action>
        </div>
        <Show when={practice()?.hasReceipt}>
          <p class="help">{t("mark.replaces")}</p>
        </Show>
      </>
    );
  }

  function ReviewBallot() {
    const challenge = () =>
      run(t("progress.challenge"), async () => {
        await active().challenge();
        setStage("challenged");
      });
    return (
      <>
        <Heading title={t("review.title")} description={t("review.description")} />
        <Card class="gap-3">
          <CardHeader>
            <h2>{t("ballot.question")}</h2>
            <strong class="text-lg">{choiceLabel(selected() === "yes" ? "yes" : "no")}</strong>
          </CardHeader>
          <CardFooter>
            <Action onClick={() => run(t("progress.cast"), checkCast)}>{t("review.cast")}</Action>
            <Action variant="outline" onClick={discard}>
              {t("review.change")}
            </Action>
          </CardFooter>
        </Card>
        <details class="detail">
          <summary>{t("review.challenge.summary")}</summary>
          <p>{t("review.challenge.body")}</p>
          <Action variant="link" onClick={challenge}>
            {t("review.challenge.action")}
          </Action>
        </details>
      </>
    );
  }

  function Ballot() {
    return (
      <Switch fallback={<MarkBallot />}>
        <Match when={practice()?.sealed}>
          <Heading title={t("closed.title")} description={t("closed.description")} />
          <div class="actions">
            <Action onClick={() => navigate("result")}>{t("closed.view")}</Action>
            <Action variant="outline" onClick={resetPractice}>
              {t("closed.restart")}
            </Action>
          </div>
        </Match>
        <Match when={stage() === "review" && practice()?.issued && !practice()?.prepared}>
          <Heading title={t("issued.title")} description={t("issued.description")} />
          <Action onClick={() => run(t("progress.checkReceipt"), checkCast)}>
            {t("issued.action")}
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
            if (file) run(t("progress.readEvidence"), () => props.read(file));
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
      run(t("progress.checkFingerprint"), async () => {
        const pin = input().trim().toLowerCase();
        if (!/^[0-9a-f]{64}$/.test(pin)) throw new Error("invalid-pin");
        if (pin !== props.req[2][0]) throw new Error("election-pin-mismatch");
        await showRequest(props.req, "import");
      });
    return (
      <Card class="mt-5">
        <CardHeader>
          <h2>{t("trust.title")}</h2>
          <p>{t("trust.body")}</p>
        </CardHeader>
        <CardContent>
          <label for="expected-pin" class="font-semibold">
            {t("trust.label")}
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
          <Action onClick={verify}>{t("trust.verify")}</Action>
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
      run(t("progress.checkEvidence"), async () => {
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
            label={t(
              props.page === "receipt" ? "evidence.import.receipt" : "evidence.import.result",
            )}
            accessibleLabel={t("evidence.import.label")}
            read={load}
          />
          <Action variant="outline" onClick={checkExample}>
            {t(props.page === "receipt" ? "evidence.example.receipt" : "evidence.example.result")}
          </Action>
          <Show when={props.page === "receipt" && practice()?.hasReceipt}>
            <Action
              variant="outline"
              onClick={() =>
                run(t("progress.checkReceipt"), async () => {
                  clearEvidence();
                  await showRequest(await active().currentReceipt(), "practice");
                })
              }
            >
              {t("evidence.current")}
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
    const position = String(verified.position);
    const dispute = ["slot-conflict", "outside-close"].includes(verified.status);
    const applyHistory = async (history: unknown) => {
      const checked = await desk.updateReceipt(req, history);
      if (!Object.hasOwn(receiptCopy, checked.verified.status))
        throw new Error("wrong-verifier-response");
      setReceipt({ ...checked, source });
    };
    return (
      <>
        <Card class={dispute ? noticeCard : receiptCard}>
          <CardHeader>
            <h2>{t(title)}</h2>
            <p>{t(description)}</p>
          </CardHeader>
          <CardContent class="grid gap-2 text-sm text-muted-foreground">
            <p>{t("receipt.position", { position })}</p>
            <Show when={source === "practice"}>
              <p>{t("receipt.saveFingerprint")}</p>
            </Show>
          </CardContent>
          <CardFooter>
            <Action onClick={() => run(t("progress.saveReceipt"), () => desk.saveEvidence(req))}>
              {t("receipt.save")}
            </Action>
            <Show when={source === "practice" && !practice()?.sealed}>
              <Action variant="outline" onClick={() => navigate("ballot")}>
                {t("receipt.replace")}
              </Action>
            </Show>
          </CardFooter>
        </Card>
        <Show
          when={verified.status === "in-snapshot" || verified.status === "awaiting-publication"}
        >
          <div class="actions">
            <FileAction
              label={t("receipt.addHistory")}
              accessibleLabel={t("receipt.addHistory")}
              read={async (file) => applyHistory(await readJSON(file))}
            />
            <Show when={practice()?.closed && practice()?.pin === verified.electionPin}>
              <Action
                variant="outline"
                onClick={() =>
                  run(t("progress.checkAgainstClose"), () =>
                    applyHistory(active().closingHistory()),
                  )
                }
              >
                {t("receipt.checkClose")}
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
        <Heading title={t("receipt.title")} description={t("receipt.description")} />
        <Show when={receipt()} keyed>
          {(evidence) => <VerifiedReceipt evidence={evidence} />}
        </Show>
        <EvidenceActions page="receipt" />
      </>
    );
  }

  function Result() {
    const close = () =>
      run(t("progress.close"), async () => {
        clearEvidence();
        await showRequest(await active().close(), "practice");
      });
    const saveHistory = () =>
      run(t("progress.saveHistory"), async () => {
        const history = active().closingHistory();
        await desk.evaluate(history);
        await desk.saveEvidence(history);
      });
    return (
      <>
        <Heading title={t("result.title")} description={t("result.description")} />
        <Show when={result()} keyed>
          {({ verified, source }) => (
            <Card class={receiptCard}>
              <CardHeader>
                <h2>{t("result.count")}</h2>
              </CardHeader>
              <CardContent>
                <div class="score">
                  <div>
                    {t("ballot.yes")}
                    <strong>{verified.yes}</strong>
                  </div>
                  <div>
                    {t("ballot.no")}
                    <strong>{verified.no}</strong>
                  </div>
                </div>
                <p>{t("result.turnout", { count: verified.turnout })}</p>
                <Show when={source === "practice"}>
                  <p class="help">{t("result.simulated")}</p>
                </Show>
              </CardContent>
            </Card>
          )}
        </Show>
        <Show when={practice() && !practice()?.closed}>
          <Card class="mt-5">
            <CardHeader>
              <h2>{t("result.finish.title")}</h2>
              <p>{t("result.finish.body")}</p>
            </CardHeader>
            <CardFooter>
              <Action onClick={close}>{t("result.finish.action")}</Action>
            </CardFooter>
          </Card>
        </Show>
        <Show when={practice()?.closed}>
          <div class="actions">
            <Show when={result()?.source === "practice"}>
              <Action variant="outline" onClick={saveHistory}>
                {t("result.saveHistory")}
              </Action>
            </Show>
            <Action
              variant="outline"
              onClick={() =>
                run(t("progress.checkClosed"), async () => {
                  clearEvidence();
                  const closed = active().closed;
                  if (!closed) throw new Error("close-required");
                  await showRequest(closed.request, "practice");
                })
              }
            >
              {t("result.checkPractice")}
            </Action>
          </div>
        </Show>
        <EvidenceActions page="result" />
      </>
    );
  }

  function ElectionDetails() {
    const details = createMemo((): { name: string; pin?: string } => {
      if (pending()) return { name: t("details.pending") };
      if (page() === "ballot" && !practice()) return { name: t("details.practice") };
      const shown = page() === "receipt" ? receipt() : page() === "result" ? result() : undefined;
      const pin = shown?.verified.electionPin ?? practice()?.pin ?? example.trust[0];
      const name =
        pin === example.trust[0]
          ? t("details.example")
          : pin === practice()?.pin
            ? t("details.yourPractice")
            : t("details.imported");
      return { name, pin };
    });
    return (
      <aside aria-label={t("details.label")}>
        <h2>{t("details.title")}</h2>
        <dl>
          <dt>{t("details.election")}</dt>
          <dd>{details().name}</dd>
          <dt>{t("details.revote")}</dt>
          <dd>{t("details.revoteRule")}</dd>
          <dt>{t("details.verifier")}</dt>
          <dd>
            {t(desk.nativeKind() === "web" ? "details.verifier.web" : "details.verifier.lean")}
          </dd>
        </dl>
        <Show when={details().pin} keyed>
          {(pin) => (
            <details class="detail">
              <summary>{t("details.fingerprint")}</summary>
              <code>{pin}</code>
            </details>
          )}
        </Show>
      </aside>
    );
  }

  return (
    <>
      <nav aria-label={t("nav.label")}>
        <For each={pages}>
          {(p) => (
            <Action
              variant="ghost"
              class={tabClass}
              data-page={p}
              aria-current={page() === p ? "page" : undefined}
              onClick={() => navigate(p)}
            >
              {t(titles[p])}
            </Action>
          )}
        </For>
      </nav>
      <output id="live" class="live" aria-live="polite">
        {progress()}
      </output>
      <main id="view" tabindex="-1" aria-busy={busy() || undefined}>
        <div class="layout">
          <section class="min-w-0">
            <Show when={error()}>
              {(message) => (
                <section class="notice" role="alert">
                  <h2 id="error-title" tabindex="-1">
                    {t("error.title")}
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

const mount = document.getElementById("desk");
if (!mount) throw new Error("missing-desk-root");
render(Desk, mount);
