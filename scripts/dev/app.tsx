// Browser wiring for the synthetic rehearsal. Keep the bearer link, platform
// errors and downloads in this host. Keep the bearer link out of display state.
import { createSignal } from "solid-js";
import { render } from "solid-js/web";
import { i18n } from "../../ui/i18n/dev.ts";
import { painted } from "../../ui/paint.ts";
import { createJourney, CheckFailed } from "./journey.ts";
import { createSession, type Failure } from "./session.ts";
import { Page } from "./view.tsx";

const session = new URLSearchParams(location.hash.slice(1)).get("session");
if (location.hash) history.replaceState(null, "", location.pathname);
// Pasting the terminal link into a previously opened tab may only change the fragment.
window.addEventListener("hashchange", () => {
  if (location.hash.startsWith("#session=")) location.reload();
});
document.title = i18n.t("title.page");

// Keep interruptions distinct from failures. A check
// that did not hold is a verification result. A service that refused, failed
// or stayed silent gave the browser nothing to verify. Anything else is a
// defect in this page.

/** The local service did not complete a request. The message is its own code. */
class ServiceFailed extends Error {
  override name = "ServiceFailed";
  /** The HTTP status. Absent when nothing answered. */
  readonly status: number | undefined;
  constructor(code: string, status?: number, options?: ErrorOptions) {
    super(code, options);
    this.status = status;
  }
}
function failure(reason: unknown): Failure {
  if (reason instanceof DOMException && reason.name === "AbortError")
    return { kind: "cancelled", code: null, status: null };
  if (reason instanceof CheckFailed) return { kind: "check", code: reason.message, status: null };
  if (reason instanceof ServiceFailed) {
    const { status, message } = reason;
    if (status === undefined) return { kind: "silent", code: null, status: null };
    return { kind: status >= 500 ? "crashed" : "refused", status, code: message || null };
  }
  return { kind: "bug", code: reason instanceof Error ? reason.name : null, status: null };
}

const isRecord = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null;

async function request(name: string, body: unknown): Promise<unknown> {
  let response: Response, text: string;
  try {
    response = await fetch("/api/" + name, {
      method: "POST",
      cache: "no-store",
      credentials: "omit",
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
      body: JSON.stringify(body),
    });
    text = await response.text();
  } catch (reason) {
    // fetch and the body reject only when no whole answer arrived.
    throw new ServiceFailed("no-answer", undefined, { cause: reason });
  }
  let reply: unknown;
  try {
    reply = JSON.parse(text);
  } catch {
    // A body that is not JSON fails the shape check of the step that asked. Engines
    // disagree on what Response.json() throws for one, so the page parses the text.
  }
  if (response.ok) return reply;
  const code =
    isRecord(reply) &&
    typeof reply["error"] === "string" &&
    /^[a-z][a-z0-9.-]{0,127}$/.test(reply["error"])
      ? reply["error"]
      : "";
  throw new ServiceFailed(code, response.status);
}
function download(name: string, data: string | Uint8Array<ArrayBuffer>) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([data], { type: "application/octet-stream" }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30_000);
}

const linked = !!session && /^[A-Za-z0-9_-]{43}$/.test(session);
const rehearsal = createSession({
  linked,
  journey: createJourney(request),
  failure,
  painted,
  download,
});
const [state, setState] = createSignal(rehearsal.state());
rehearsal.subscribe((next) => {
  const attention = next.attention;
  const move = attention && attention.turn !== state().attention?.turn;
  setState(next);
  if (move)
    queueMicrotask(() => {
      if (state().attention !== attention) return;
      const selector = { choice: "#choice input", stage: "#stage", failure: "#failure-title" }[
        attention.place
      ];
      document.querySelector<HTMLElement>(selector)?.focus();
    });
});
// Reloading loses the browser’s current session and exact retry state.
window.addEventListener("beforeunload", (event) => {
  if (!state().underWay) return;
  event.preventDefault();
  // Chrome before 119 asks only when the legacy property is set.
  event.returnValue = true;
});
const mount = document.getElementById("app");
if (!mount) throw Error("missing-app-root");
render(() => <Page state={state()} send={(intent) => void rehearsal.send(intent)} />, mount);
