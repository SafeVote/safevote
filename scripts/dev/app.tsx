// Keys and ballot openings stay in this page. The server sees the public
// modulus, two encrypted signed packets and the election pin at close.
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Panel } from "../../ui/components/card.tsx";
import { i18n } from "../../ui/i18n/dev.ts";
import type { Credential, Election, Envelope, Receipt } from "../../remote/protocol.ts";
import type { RecountSummary } from "../../remote/recount.ts";

const B = SafeVoteBox,
  C = SafeVoteCount,
  W = SafeVoteWeb;
const { t, rich, lookup } = i18n;
type Evidence = { record: string; changed: string; proofs: RecountSummary[]; rejection: string };
type Step = 0 | 1 | 2 | 3 | 4;
const steps = ["flow.setUp", "flow.cast", "flow.replace", "flow.verify"] as const;
const session = new URLSearchParams(location.hash.slice(1)).get("session");
if (location.hash) history.replaceState(null, "", location.pathname);
// Pasting the terminal link into a previously opened tab may only change the fragment.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#session=")) location.reload();
});

async function request(name: string, body: unknown): Promise<unknown> {
  const response = await fetch("/api/" + name, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error("request-failed");
  const reply: unknown = await response.json();
  return reply;
}
function download(name: string, data: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
function check(ok: unknown): asserts ok {
  if (!ok) throw Error("verification-failed");
}
// Replies from the local service are untrusted until these shapes hold.
const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;
const isStrings = (x: unknown): x is string[] =>
  Array.isArray(x) && x.every((item) => typeof item === "string");
const isReceipt = (x: unknown): x is Receipt => isStrings(x) && x.length === 5;
function isSummary(x: unknown): x is RecountSummary {
  return (
    isRecord(x) &&
    x["check"] === "verified-recount" &&
    typeof x["electionPin"] === "string" &&
    typeof x["close"] === "string" &&
    typeof x["admissions"] === "number" &&
    typeof x["turnout"] === "number" &&
    typeof x["receipt"] === "string" &&
    Array.isArray(x["totals"]) &&
    x["totals"].every((n) => typeof n === "number")
  );
}
function isEvidence(x: unknown): x is Evidence {
  return (
    isRecord(x) &&
    typeof x["record"] === "string" &&
    typeof x["changed"] === "string" &&
    typeof x["rejection"] === "string" &&
    Array.isArray(x["proofs"]) &&
    x["proofs"].every(isSummary)
  );
}
// The final tally row: its kind, the decryption shares and the claimed totals.
function tallyRow(line: string | undefined): [unknown, unknown[]] {
  const row: unknown = JSON.parse(line ?? "");
  check(Array.isArray(row) && row[0] === "tally" && Array.isArray(row[2]));
  return [row[1], row[2]];
}
async function checkResults(e: Election, evidence: Evidence, tickets: Receipt[], choice: number) {
  const { record, changed, proofs, rejection } = evidence;
  check(proofs.length === 2 && rejection === "wrong-total" && record !== changed);
  // Both receipts must trace through the same record. Either failure fails the step.
  await Promise.all(
    tickets.map(async (ticket, i) => {
      const web = await C.recount(e.pin, C.lines([record]), ticket);
      const lean = proofs[i];
      check(
        lean &&
          web.check === "verified-recount" &&
          web.electionPin === e.pin &&
          web.admissions === 2 &&
          web.turnout === 1 &&
          web.receipt === (i === 0 ? "superseded" : "counted") &&
          web.check === lean.check &&
          web.electionPin === lean.electionPin &&
          web.close === lean.close &&
          web.admissions === lean.admissions &&
          web.turnout === lean.turnout &&
          web.receipt === lean.receipt &&
          web.totals.length === 3 &&
          web.totals.every((n, j) => n === Number(j === choice)) &&
          JSON.stringify(web.totals) === JSON.stringify(lean.totals),
      );
    }),
  );
  // Verify that the control differs only in the claimed result, and that its
  // plausible-looking total still adds up. A parse error is not a passing test.
  const lines = record.trimEnd().split("\n"),
    copy = changed.trimEnd().split("\n");
  const [shares] = tallyRow(lines.pop()),
    [editedShares, editedTotals] = tallyRow(copy.pop());
  check(
    JSON.stringify(lines) === JSON.stringify(copy) &&
      JSON.stringify(shares) === JSON.stringify(editedShares) &&
      editedTotals.length === 3 &&
      editedTotals.every((n, j) => n === String(Number(j === (choice + 1) % 3))),
  );
  try {
    await C.recount(e.pin, C.lines([changed]));
  } catch (error) {
    if (error instanceof Error && error.message === "wrong-total") return;
    throw error;
  }
  throw Error("verification-failed");
}

function CheckMark() {
  return (
    <svg aria-hidden="true" width="21" height="21" viewBox="0 0 22 22" fill="none">
      <circle cx="11" cy="11" r="10" fill="#116249" />
      <path
        d="m6 11 3.2 3.3L16 7.5"
        stroke="#fff"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}
function Diagram() {
  return (
    <svg class="illustration" aria-hidden="true" viewBox="0 0 310 150" fill="none">
      <g stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">
        <path
          d="M76 44h38q12 0 12 12v8q0 11 12 11h55M76 106h38q12 0 12-12v-8q0-11 12-11h55"
          stroke="#75a294"
          stroke-dasharray="4 6"
        />
        <path
          d="M76 106h38q12 0 12-12v-8q0-11 12-11h55m-7-7 7 7-7 7"
          stroke="#0d6350"
          stroke-width="2.6"
        />
        <rect x="12" y="19" width="64" height="48" rx="8" fill="#f7fcf8" stroke="#92b2a7" />
        <path d="M26 34h36m-36 9h27m-27 9h33" stroke="#97b8aa" stroke-width="3" />
        <rect x="12" y="83" width="64" height="48" rx="8" fill="white" stroke="#107259" />
        <path d="M26 97h36m-36 9h27m-27 9h33" stroke="#60a58d" stroke-width="3" />
        <circle cx="71" cy="125" r="14" fill="#0d684e" stroke="#0d684e" />
        <path d="m64 125 5 5 9-10" stroke="#fff" stroke-width="2.5" />
        <path d="M207 49h81v70a9 9 0 0 1-9 9h-63a9 9 0 0 1-9-9Z" fill="#d1e5d8" stroke="#397965" />
        <rect x="201" y="42" width="93" height="15" rx="4" fill="white" stroke="#397965" />
        <path d="M220 49h55" stroke="#397965" stroke-width="3" />
        <path d="M226 48V18h43v30" fill="#fff" stroke="#397965" />
        <path d="m238 33 6 6 12-13" stroke="#0c694f" stroke-width="3.5" />
        <rect x="224" y="75" width="47" height="33" rx="6" fill="#fcfffa" stroke="#6ba08b" />
        <path d="M236 87h23m-23 9h16" stroke="#6ba08b" stroke-width="3" />
      </g>
    </svg>
  );
}
function Demo() {
  const [step, setStep] = createSignal<Step>(0);
  const [working, setWorking] = createSignal("");
  const [error, setError] = createSignal("");
  const [election, setElection] = createSignal<Election>();
  const [selection, setSelection] = createSignal<number>();
  const [receipts, setReceipts] = createSignal<Receipt[]>([]);
  const [result, setResult] = createSignal<Evidence>();
  const [pending, setPending] = createSignal<{ packet: Envelope; tracker: string }>();
  let key: Credential | undefined;
  let finalChoice = 0;
  const contest = () => election()?.contests[0];
  async function act(fn: () => Promise<void>) {
    if (working()) return;
    setError("");
    try {
      await fn();
      document.getElementById("stage")?.focus();
    } catch (reason) {
      // Only the named service failure has its own advice. Anything else is a failed check.
      const code =
        reason instanceof Error && reason.message === "request-failed" ? reason.message : "";
      setError(lookup("error." + code) ?? t("error.fallback"));
    } finally {
      setWorking("");
    }
  }
  async function begin() {
    setWorking(t("progress.key"));
    const secret = W.hex(B.random(32));
    const file = await B.register(secret);
    const credential = await B.unlock(file, secret);
    setWorking(t("progress.election"));
    const started = await request("start", file[1]);
    check(Array.isArray(started) && started.length === 2 && typeof started[0] === "string");
    const e = await B.election(started[0], started[1]);
    check(
      e.eligible === 1 &&
        e.contests.length === 1 &&
        JSON.stringify(e.contests[0]?.choices) === JSON.stringify(["Yes", "No", "Leave blank"]) &&
        W.hex(await B.addKey(await B.empty(), credential.voter)) === e.roll,
    );
    key = credential;
    setReceipts([]);
    setResult(undefined);
    setPending(undefined);
    setSelection(undefined);
    setElection(e);
    setStep(1);
  }
  async function cast() {
    const e = election(),
      mark = selection(),
      revision = receipts().length + 1;
    check(e && mark !== undefined);
    let attempt = pending();
    if (!attempt) {
      check(key);
      setWorking(t("progress.encrypt"));
      const draft = await B.prepare(e, key.voter, revision, [mark]);
      const packet = await B.authorize(e, key, draft.body);
      attempt = { packet, tracker: W.hex(await B.tracker(e, draft.body)) };
      setPending(attempt);
    }
    setWorking(t("progress.receipt"));
    const ticket = await request("cast", attempt.packet);
    await B.receipt(e, ticket, attempt.tracker);
    check(isReceipt(ticket) && ticket[1] === String(revision - 1));
    setReceipts((previous) => [...previous, ticket]);
    setPending(undefined);
    setSelection(undefined);
    if (revision === 2) {
      finalChoice = mark;
      key = undefined;
    }
    setStep(revision === 1 ? 2 : 3);
  }
  async function close() {
    const e = election();
    check(e);
    setWorking(t("progress.close"));
    const evidence = await request("finish", e.pin);
    check(isEvidence(evidence));
    setWorking(t("progress.recount"));
    await checkResults(e, evidence, receipts(), finalChoice);
    setResult(evidence);
    setStep(4);
  }
  return (
    <>
      <h1>{t("intro.title")}</h1>
      <p class="lead">{t("intro.lead")}</p>
      <Show
        when={session && /^[A-Za-z0-9_-]{43}$/.test(session)}
        fallback={
          <Panel class="sheet mt-8">
            <h2>{t("link.title")}</h2>
            <p>
              {rich(
                "link.body",
                { strong: (text) => <strong>{text}</strong> },
                { command: "make dev" },
              )}
            </p>
          </Panel>
        }
      >
        <ol class="flow" aria-label={t("flow.label")}>
          <For each={steps}>
            {(label, i) => (
              <li
                class="step"
                classList={{ complete: i() < step() }}
                aria-current={i() === step() ? "step" : undefined}
              >
                <span aria-hidden="true">{i() < step() ? t("flow.done") : i() + 1}</span>
                {t(label)}
              </li>
            )}
          </For>
        </ol>
        <output class="progress" hidden={!working()} aria-live="polite">
          {working()}
        </output>
        <p class="alert" hidden={!error()} role="alert">
          {error()}
        </p>
        <div class="columns">
          <Panel class="sheet" aria-busy={!!working()}>
            <Switch>
              <Match when={step() === 0}>
                <p class="eyebrow">{t("start.eyebrow")}</p>
                <h2 id="stage" tabindex="-1">
                  {t("start.title")}
                </h2>
                <p>{t("start.body")}</p>
                <p class="small">{t("start.note")}</p>
                <Button class="main-action" disabled={!!working()} onClick={() => void act(begin)}>
                  {t("start.action")}
                </Button>
              </Match>
              <Match when={step() === 1 || step() === 2}>
                <p class="eyebrow">{t(step() === 1 ? "ballot.first" : "ballot.replacement")}</p>
                <h2 id="stage" tabindex="-1">
                  {contest()?.name}
                </h2>
                <p>{t(step() === 1 ? "ballot.first.body" : "ballot.replacement.body")}</p>
                <fieldset disabled={!!working() || !!pending()}>
                  <legend>{t("ballot.legend")}</legend>
                  <For each={contest()?.choices}>
                    {(name, i) => (
                      <label class="choice">
                        <input
                          type="radio"
                          name="mark"
                          value={i()}
                          checked={selection() === i()}
                          onChange={() => setSelection(i())}
                        />
                        {name}
                      </label>
                    )}
                  </For>
                </fieldset>
                <Button
                  class="main-action"
                  disabled={!!working() || selection() === undefined}
                  onClick={() => void act(cast)}
                >
                  {t(
                    pending() && !working()
                      ? "ballot.retry"
                      : step() === 1
                        ? "ballot.cast"
                        : "ballot.castReplacement",
                  )}
                </Button>
              </Match>
              <Match when={step() === 3}>
                <p class="eyebrow">{t("close.eyebrow")}</p>
                <h2 id="stage" tabindex="-1">
                  {t("close.title")}
                </h2>
                <p>{t("close.body")}</p>
                <p>{t("close.checks")}</p>
                <Button class="main-action" disabled={!!working()} onClick={() => void act(close)}>
                  {t("close.action")}
                </Button>
              </Match>
              <Match when={result()} keyed>
                {(proof) => (
                  <>
                    <p class="eyebrow">{t("result.eyebrow")}</p>
                    <h2 id="stage" tabindex="-1">
                      {t("result.title")}
                    </h2>
                    <div>
                      <For each={contest()?.choices}>
                        {(name, i) => (
                          <div
                            class="metric"
                            classList={{ selected: proof.proofs[1]?.totals[i()] === 1 }}
                          >
                            <span>{name}</span>
                            <strong>{proof.proofs[1]?.totals[i()]}</strong>
                          </div>
                        )}
                      </For>
                    </div>
                    <div class="checks">
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>{t("result.original.title")}</h3>
                          <p class="small">{t("result.original.body")}</p>
                        </div>
                      </div>
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>{t("result.changed.title")}</h3>
                          <p class="small">
                            {rich(
                              "result.changed.body",
                              { strong: (text) => <strong>{text}</strong> },
                              {
                                choice: contest()?.choices[(finalChoice + 1) % 3] ?? "",
                                code: proof.rejection,
                              },
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                    <Button
                      variant="outline"
                      class="main-action"
                      disabled={!!working()}
                      onClick={() => void act(begin)}
                    >
                      {t("result.restart")}
                    </Button>
                  </>
                )}
              </Match>
            </Switch>
          </Panel>
          <Panel class="evidence bg-secondary shadow-none">
            <Show
              when={step() > 0}
              fallback={
                <>
                  <Diagram />
                  <h2>{t("explain.title")}</h2>
                  <p>{t("explain.body")}</p>
                  <p class="small">{t("explain.note")}</p>
                </>
              }
            >
              <h2>{t("receipts.title")}</h2>
              <Show when={receipts().length} fallback={<p>{t("receipts.empty")}</p>}>
                <For each={receipts()}>
                  {(receipt, i) => (
                    <div class="receipt">
                      <div class="spaced">
                        <h3>{t(i() === 0 ? "receipts.first" : "receipts.replacement")}</h3>
                        <span class="tag" classList={{ old: !!result() && !i() }}>
                          {t(
                            result()
                              ? i() === 0
                                ? "receipts.superseded"
                                : "receipts.counted"
                              : "receipts.received",
                          )}
                        </span>
                      </div>
                      <code>{receipt[3]}</code>
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() =>
                          download("receipt-" + (i() + 1) + ".json", JSON.stringify(receipt))
                        }
                      >
                        {t("receipts.save", { number: i() + 1 })}
                      </Button>
                    </div>
                  )}
                </For>
              </Show>
              <details>
                <summary>{t("fingerprint.summary")}</summary>
                <code>{election()?.pin}</code>
                <p class="small">{t("fingerprint.body")}</p>
              </details>
              <Show when={result()} keyed>
                {(proof) => (
                  <>
                    <h3>{t("files.title")}</h3>
                    <p class="small">{t("files.body")}</p>
                    <div class="flex flex-col items-start">
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() => download("original.ndjson", proof.record)}
                      >
                        {t("files.original")}
                      </Button>
                      <Button
                        class="justify-start"
                        variant="link"
                        size="sm"
                        onClick={() => download("changed.ndjson", proof.changed)}
                      >
                        {t("files.changed")}
                      </Button>
                    </div>
                    <details>
                      <summary>{t("files.lean.summary")}</summary>
                      <p class="small">{t("files.lean.body")}</p>
                      <code>
                        {".lake/build/bin/safevote recount " +
                          (election()?.pin ?? "") +
                          " < original.ndjson"}
                      </code>
                    </details>
                  </>
                )}
              </Show>
              <Show when={!result()}>
                <p class="small">{t("receipts.keepOpen")}</p>
              </Show>
            </Show>
          </Panel>
        </div>
      </Show>
    </>
  );
}
const mount = document.getElementById("app");
if (!mount) throw Error("missing-app-root");
render(Demo, mount);
