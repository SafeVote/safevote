// Keys and ballot openings stay in this page. The server sees the public
// modulus, two encrypted signed packets and the election pin at close.
import { createSignal, For, Match, Show, Switch } from "solid-js";
import { render } from "solid-js/web";
import { Button } from "../../ui/components/button.tsx";
import { Card } from "../../ui/components/card.tsx";

const B = globalThis.SafeVoteBox,
  C = globalThis.SafeVoteCount,
  W = globalThis.SafeVoteWeb;
type Election = Awaited<ReturnType<typeof B.election>>;
type Credential = Awaited<ReturnType<typeof B.unlock>>;
type Ticket = [string, string, string, string, string];
type Check = Awaited<ReturnType<typeof C.recount>>;
type Evidence = { record: string; changed: string; proofs: Check[]; rejection: string };
type Packet = Awaited<ReturnType<typeof B.authorize>>;
type Step = 0 | 1 | 2 | 3 | 4;
const session = new URLSearchParams(location.hash.slice(1)).get("session");
if (location.hash) history.replaceState(null, "", location.pathname);
// Pasting the terminal link into a previously opened tab may only change the fragment.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#session=")) location.reload();
});

async function request<T>(name: string, body: unknown): Promise<T> {
  const response = await fetch("/api/" + name, {
    method: "POST",
    cache: "no-store",
    credentials: "omit",
    headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw Error("request-failed");
  return response.json();
}
function download(name: string, data: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}
function check(ok: unknown) {
  if (!ok) throw Error("verification-failed");
}
async function checkResults(e: Election, evidence: Evidence, tickets: Ticket[], choice: number) {
  const { record, changed, proofs, rejection } = evidence;
  check(proofs.length === 2 && rejection === "wrong-total" && record !== changed);
  for (const [i, ticket] of tickets.entries()) {
    const web = await C.recount(e.pin, C.lines([record]), ticket);
    const lean = proofs[i];
    check(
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
  }
  // Verify that the control differs only in the claimed result, and that its
  // plausible-looking total still adds up. A parse error is not a passing test.
  const lines = record.trimEnd().split("\n"),
    copy = changed.trimEnd().split("\n");
  const last = JSON.parse(lines.pop()!),
    edited = JSON.parse(copy.pop()!);
  check(
    JSON.stringify(lines) === JSON.stringify(copy) &&
      last[0] === "tally" &&
      edited[0] === "tally" &&
      JSON.stringify(last[1]) === JSON.stringify(edited[1]) &&
      edited[2].length === 3 &&
      edited[2].every((n, j) => n === String(Number(j === (choice + 1) % 3))),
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
  const [receipts, setReceipts] = createSignal<Ticket[]>([]);
  const [result, setResult] = createSignal<Evidence>();
  const [pending, setPending] = createSignal<{ packet: Packet; tracker: string }>();
  let key: Credential | undefined;
  let finalChoice: number;
  async function act(fn: () => Promise<void>) {
    if (working()) return;
    setError("");
    try {
      await fn();
      document.getElementById("stage")?.focus();
    } catch (reason) {
      setError(
        reason instanceof Error && reason.message === "request-failed"
          ? "The local service could not complete this step. Check the terminal and retry. Reopen its private link to start over."
          : "This step could not be verified. Don’t rely on this result. Retry or reopen the private link to start over.",
      );
    } finally {
      setWorking("");
    }
  }
  async function begin() {
    setWorking("Creating a temporary voting key in this browser…");
    const secret = W.hex(B.random(32));
    const file = await B.register(secret);
    const credential = await B.unlock(file, secret);
    setWorking("Preparing the election keys and checking the configuration with Lean…");
    const [pin, cfg] = await request<[string, unknown]>("start", file[1]);
    const e = await B.election(pin, cfg);
    check(
      e.eligible === 1 &&
        e.contests.length === 1 &&
        JSON.stringify(e.contests[0].choices) === JSON.stringify(["Yes", "No", "Leave blank"]) &&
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
    const e = election()!,
      mark = selection()!,
      revision = receipts().length + 1;
    let attempt = pending();
    if (!attempt) {
      setWorking("Encrypting the choice and signing the return in your browser…");
      const draft = await B.prepare(e, key!.voter, revision, [mark]);
      const packet = await B.authorize(e, key!, draft.body);
      attempt = { packet, tracker: W.hex(await B.tracker(e, draft.body)) };
      setPending(attempt);
    }
    setWorking("Checking the proof in Lean and verifying the signed receipt…");
    const ticket = await request<Ticket>("cast", attempt.packet);
    await B.receipt(e, ticket, attempt.tracker);
    check(ticket[1] === String(revision - 1));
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
    const e = election()!;
    setWorking(
      "Closing the election, collecting witness signatures and checking the tally with Lean…",
    );
    const evidence = await request<Evidence>("finish", e.pin);
    setWorking("Recounting the same record and testing a changed copy in your browser…");
    await checkResults(e, evidence, receipts(), finalChoice);
    setResult(evidence);
    setStep(4);
  }
  return (
    <>
      <h1>See which vote counts.</h1>
      <p class="lead">
        Cast a ballot, replace it, then see how Lean and your browser check the result. Everything
        runs on this computer.
      </p>
      <Show
        when={session && /^[A-Za-z0-9_-]{43}$/.test(session)}
        fallback={
          <Card class="sheet mt-8">
            <h2>Open the private link</h2>
            <p>
              Run <strong>make dev</strong> in the project folder and open the full link printed in
              the terminal. Each new rehearsal uses a fresh voting key.
            </p>
          </Card>
        }
      >
        <ol class="flow" aria-label="Rehearsal progress">
          <For each={["Set up", "Cast", "Replace", "Verify"]}>
            {(label, i) => (
              <li
                class="step"
                classList={{ complete: i() < step() }}
                aria-current={i() === step() ? "step" : undefined}
              >
                <span aria-hidden="true">{i() < step() ? "✓" : i() + 1}</span>
                {label}
              </li>
            )}
          </For>
        </ol>
        <p class="progress" hidden={!working()} role="status" aria-live="polite">
          {working()}
        </p>
        <p class="alert" hidden={!error()} role="alert">
          {error()}
        </p>
        <div class="columns">
          <Card class="sheet" aria-busy={!!working()}>
            <Switch>
              <Match when={step() === 0}>
                <p class="eyebrow">Cedar County · Practice election</p>
                <h2 id="stage" tabindex="-1">
                  One voter, two receipts
                </h2>
                <p>
                  You’ll vote on Sunday opening hours for a library. Try two different answers and
                  check that only your last ballot counts.
                </p>
                <p class="small">
                  Your browser creates a temporary voting key. No account, database setup or real
                  voter information is needed.
                </p>
                <Button class="main-action" disabled={!!working()} onClick={() => void act(begin)}>
                  Start rehearsal
                </Button>
              </Match>
              <Match when={step() === 1 || step() === 2}>
                <p class="eyebrow">{step() === 1 ? "First ballot" : "Replacement ballot"}</p>
                <h2 id="stage" tabindex="-1">
                  {election()!.contests[0].name}
                </h2>
                <p>
                  {step() === 1
                    ? "Your browser encrypts your selection before sending it to the local service."
                    : "The first ballot has a signed receipt. Choose again to replace it. The first receipt will still be verifiable."}
                </p>
                <fieldset disabled={!!working() || !!pending()}>
                  <legend>Choose one option</legend>
                  <For each={election()!.contests[0].choices}>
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
                  {pending() && !working()
                    ? "Retry same ballot"
                    : step() === 1
                      ? "Cast ballot"
                      : "Cast replacement"}
                </Button>
              </Match>
              <Match when={step() === 3}>
                <p class="eyebrow">Ready to count</p>
                <h2 id="stage" tabindex="-1">
                  Both ballots were received.
                </h2>
                <p>
                  Close the election now. A simulated clock advances to the deadline so you don’t
                  have to wait.
                </p>
                <p>
                  Lean and the browser will check both receipts, recount the election and test a
                  copy with the winning option changed.
                </p>
                <Button class="main-action" disabled={!!working()} onClick={() => void act(close)}>
                  Close and verify
                </Button>
              </Match>
              <Match when={result()} keyed>
                {(proof) => (
                  <>
                    <p class="eyebrow">Verified by Lean and the browser</p>
                    <h2 id="stage" tabindex="-1">
                      Only your replacement counted.
                    </h2>
                    <div>
                      <For each={election()!.contests[0].choices}>
                        {(name, i) => (
                          <div
                            class="metric"
                            classList={{ selected: proof.proofs[1].totals[i()] === 1 }}
                          >
                            <span>{name}</span>
                            <strong>{proof.proofs[1].totals[i()]}</strong>
                          </div>
                        )}
                      </For>
                    </div>
                    <div class="checks">
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>Original record verified</h3>
                          <p class="small">
                            Both checks found two accepted ballots and one counted vote. The result
                            matches your second selection.
                          </p>
                        </div>
                      </div>
                      <div class="outcome">
                        <CheckMark />
                        <div>
                          <h3>Changed total rejected</h3>
                          <p class="small">
                            A separate copy moved the vote to “
                            {election()!.contests[0].choices[(finalChoice + 1) % 3]}”. The turnout
                            still matched. Lean and your browser both reported{" "}
                            <strong>wrong-total</strong>.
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
                      Start another rehearsal
                    </Button>
                  </>
                )}
              </Match>
            </Switch>
          </Card>
          <Card class="evidence">
            <Show
              when={step() > 0}
              fallback={
                <>
                  <Diagram />
                  <h2>What does a receipt prove?</h2>
                  <p>
                    It shows the election service accepted a specific encrypted ballot. It leaves
                    out the choice.
                  </p>
                  <p class="small">
                    After the count you can check whether that ballot counted or a later one
                    replaced it.
                  </p>
                </>
              }
            >
              <h2>Your receipts</h2>
              <Show
                when={receipts().length}
                fallback={
                  <p>
                    After each ballot, the browser checks the service’s signature and matches the
                    receipt to the encrypted return.
                  </p>
                }
              >
                <For each={receipts()}>
                  {(receipt, i) => (
                    <div class="receipt">
                      <div class="spaced">
                        <h3>{i() === 0 ? "First ballot" : "Replacement"}</h3>
                        <span class="tag" classList={{ old: !!result() && !i() }}>
                          {result() ? (i() === 0 ? "Superseded" : "Counted") : "Received"}
                        </span>
                      </div>
                      <code>{receipt[3]}</code>
                      <Button
                        class="download"
                        variant="link"
                        onClick={() =>
                          download("receipt-" + (i() + 1) + ".json", JSON.stringify(receipt))
                        }
                      >
                        Save receipt {i() + 1}
                      </Button>
                    </div>
                  )}
                </For>
              </Show>
              <details>
                <summary>Election fingerprint</summary>
                <code>{election()!.pin}</code>
                <p class="small">
                  The same code identifies the ballot, public keys and eligible roll in both
                  verifiers.
                </p>
              </details>
              <Show when={result()} keyed>
                {(proof) => (
                  <>
                    <h3>Check the files yourself</h3>
                    <p class="small">
                      Each download contains the exact record checked by both verifiers.
                    </p>
                    <div class="flex flex-col items-start">
                      <Button
                        class="download"
                        variant="link"
                        onClick={() => download("original.ndjson", proof.record)}
                      >
                        Download original record
                      </Button>
                      <Button
                        class="download"
                        variant="link"
                        onClick={() => download("changed.ndjson", proof.changed)}
                      >
                        Download changed copy
                      </Button>
                    </div>
                    <details>
                      <summary>Run the Lean verifier</summary>
                      <p class="small">
                        From the repository root, supply the path to each downloaded file.
                      </p>
                      <code>
                        {".lake/build/bin/safevote recount " +
                          election()!.pin +
                          " < original.ndjson"}
                      </code>
                    </details>
                  </>
                )}
              </Show>
              <Show when={!result()}>
                <p class="small">
                  Keep this tab open. Reloading discards the temporary voting key.
                </p>
              </Show>
            </Show>
          </Card>
        </div>
      </Show>
    </>
  );
}
render(Demo, document.getElementById("app")!);
