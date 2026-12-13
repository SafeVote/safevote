// Bind the organizer's reviewed scope to a same-origin request and a mounted,
// visible dashboard. Reload and foreground changes only read the assignment.
import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import { Button } from "../../ui/components/button.tsx";
import { boundedJson } from "../../ui/format2-voter/transport.ts";
import { i18n } from "../../ui/i18n/organizer.ts";
import { isFields } from "../fields.ts";
import { createOpenCountSession, type OpenCountState } from "./logic/open-count.ts";
import type { OpenCountScope } from "./open-count-port.ts";
import { OpenCountPendingView, OpenCountView } from "./open-count-view.tsx";

async function request(scope?: OpenCountScope): Promise<unknown> {
  const response = await fetch(scope ? "/manage/open-count/finish" : "/manage/open-count", {
    mode: "same-origin",
    credentials: "same-origin",
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(180000),
    ...(scope && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      referrerPolicy: "strict-origin",
      body: JSON.stringify(scope),
    }),
  });
  if (response.status === 401 || response.status === 403) throw Error("forbidden");
  if (response.status === 409) {
    const value = await boundedJson(response, 409);
    if (isFields(value) && Object.keys(value).length === 1 && value["error"] === "stale-review")
      throw Error("stale");
    throw Error("unconfirmed");
  }
  return boundedJson(response);
}
export function OpenCountHost(props: {
  reference: () => Promise<string>;
  assigned: (active: boolean) => void;
}): JSX.Element {
  const [state, setState] = createSignal<OpenCountState | null>(null);
  const [failed, setFailed] = createSignal(false);
  let epoch = 0;
  const session = createOpenCountSession(
    { reference: props.reference, load: () => request(), finish: request },
    (next) => {
      setState(next);
      props.assigned(next !== null);
    },
  );
  function pending() {
    const current = state();
    return current?.phase === "done" ? null : current;
  }
  function completed() {
    const current = state();
    return current?.phase === "done" ? current.report : null;
  }
  function refresh() {
    const mine = ++epoch;
    setFailed(false);
    if (document.hidden) session.suspend();
    else
      void session.refresh().catch(() => {
        if (mine === epoch) setFailed(true);
      });
  }
  onMount(() => {
    document.addEventListener("visibilitychange", refresh);
    refresh();
    onCleanup(() => {
      epoch++;
      session.dispose();
      document.removeEventListener("visibilitychange", refresh);
    });
  });
  return (
    <>
      <Show when={failed()}>
        <p role="alert">{i18n.t("review.unavailable")}</p>
        <Button onClick={refresh}>{i18n.t("review.reload")}</Button>
      </Show>
      <Show when={completed()}>{(report) => <OpenCountView report={report()} />}</Show>
      <Show when={pending()}>
        {(current) => (
          <OpenCountPendingView
            scope={current().scope}
            phase={current().phase}
            review={() => session.review()}
            cancel={() => session.cancel()}
            confirm={() => void session.confirm()}
            refresh={refresh}
          />
        )}
      </Show>
    </>
  );
}
