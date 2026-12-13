// Host for the two role-scoped actions. A read only supplies fields to
// review. There is no implicit write after refresh, sign-in or tab return.
import { replacementMatch } from "./operation-port.ts";
import { createSignal, onMount, onCleanup, Show, type JSX } from "solid-js";
import { decode, boundedJson } from "../../ui/format2-voter/transport.ts";
import { Button } from "../../ui/components/button.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";
import { OperationPanel } from "./operation.tsx";
import {
  createOperationSession,
  isOperation,
  isResult,
  operationConflict,
  operationFilename,
  type Ports,
  type State,
} from "./logic/operation.ts";

const { t } = i18n;
async function request(path: string, options: RequestInit = {}) {
  const response = await fetch(path, {
    mode: "same-origin",
    cache: "no-store",
    credentials: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(180000),
    ...options,
  });
  if (response.status === 409) throw Error(operationConflict(await boundedJson(response, 409)));
  if (response.status === 401 || response.status === 403) throw Error("forbidden");
  const value = await boundedJson(response);
  if (!value || typeof value !== "object" || Array.isArray(value)) throw Error("invalid-response");
  return value;
}
const load: Ports["load"] = async () => {
  const value = await request("/manage/operation");
  if (
    Object.keys(value).length !== 1 ||
    !("operation" in value) ||
    !(value.operation === null || isOperation(value.operation))
  )
    throw Error("invalid-response");
  return value.operation;
};
const submit: Ports["submit"] = async ({ action, definition, election, head, ...review }) => {
  const headers = new Headers({ "Content-Type": "application/json" });
  if (action === "replace") {
    const match = replacementMatch(review);
    if (!match) throw Error("stale");
    headers.set("If-Match", match);
  }
  const value = await request("/manage/api/" + action, {
    method: "POST",
    // WebKit sends a null Origin for same-origin POSTs under no-referrer.
    // Keep the request on this origin and omit the page path and query.
    referrerPolicy: "strict-origin",
    headers,
    body: JSON.stringify({ definition, election, head }),
  });
  if (
    action === "replace" &&
    Object.keys(value).length === 1 &&
    "history" in value &&
    typeof value.history === "string"
  )
    return { result: { action }, file: decode(value.history, 16 * 1024 * 1024) };
  if (
    action === "finish" &&
    Object.keys(value).length === 3 &&
    "tally" in value &&
    typeof value.tally === "string" &&
    "counted" in value &&
    "totals" in value
  ) {
    const result = { action, counted: value.counted, totals: value.totals };
    if (isResult(result)) return { result, file: decode(value.tally, 16 * 1024 * 1024) };
  }
  throw Error("invalid-response");
};
function download(action: "finish" | "replace", bytes: Uint8Array) {
  const filename = operationFilename(action, bytes);
  if (!filename) return;
  const url = URL.createObjectURL(
    new Blob([new Uint8Array(bytes)], { type: "application/octet-stream" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export function OperationHost(props: {
  reference: () => Promise<string>;
  assigned: (value: boolean) => void;
}): JSX.Element {
  const [state, set] = createSignal<State | null>(null);
  const [error, setError] = createSignal(false);
  let epoch = 0;
  const session = createOperationSession(
    { reference: props.reference, load, submit, download },
    (next) => {
      set(next);
      props.assigned(next !== null);
    },
  );
  function refresh() {
    const mine = ++epoch;
    setError(false);
    void session.refresh().catch(() => {
      if (mine === epoch) setError(true);
    });
  }
  function visibility() {
    if (document.hidden) {
      epoch++;
      session.suspend();
    } else refresh();
  }
  onMount(() => {
    visibility();
    document.addEventListener("visibilitychange", visibility);
    onCleanup(() => {
      epoch++;
      session.dispose();
      document.removeEventListener("visibilitychange", visibility);
    });
  });
  return (
    <>
      <Show when={error()}>
        <p role="alert">{t("review.unavailable")}</p>
        <Button onClick={refresh}>{t("review.reload")}</Button>
      </Show>
      <Show when={state()}>
        {(value) => (
          <OperationPanel
            phase={value().phase}
            operation={value().operation}
            result={value().result}
            review={() => session.review()}
            cancel={() => session.cancel()}
            confirm={() => void session.confirm()}
            refresh={refresh}
            download={() => void session.download()}
          />
        )}
      </Show>
    </>
  );
}
