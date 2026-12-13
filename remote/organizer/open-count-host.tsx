// Read only while this account's dashboard is visible. A hidden or replaced
// dashboard discards its report and any later response to the previous load.
import { createSignal, onCleanup, onMount, Show, type JSX } from "solid-js";
import { isFields } from "../fields.ts";
import { request } from "./account-host.ts";
import { isOpenCountReport, type OpenCountReport } from "./open-count-port.ts";
import { OpenCountView } from "./open-count-view.tsx";
import { Button } from "../../ui/components/button.tsx";
import { i18n } from "../../ui/i18n/organizer.ts";

export function OpenCountHost(props: { assigned: (active: boolean) => void }): JSX.Element {
  const [report, setReport] = createSignal<OpenCountReport>();
  const [failed, setFailed] = createSignal(false);
  let epoch = 0;

  async function load(mine: number) {
    try {
      const result = await request("/manage/open-count");
      if (mine !== epoch || document.hidden) return;
      if (!isFields(result) || Object.keys(result).length !== 1) throw Error("invalid-response");
      const next = result["report"];
      if (next === null) return;
      if (!isOpenCountReport(next)) throw Error("invalid-response");
      setReport(next);
      props.assigned(true);
    } catch {
      if (mine === epoch && !document.hidden) setFailed(true);
    }
  }
  function refresh() {
    epoch++;
    setReport(undefined);
    props.assigned(false);
    setFailed(false);
    if (!document.hidden) void load(epoch);
  }
  onMount(() => {
    document.addEventListener("visibilitychange", refresh);
    refresh();
    onCleanup(() => {
      epoch++;
      document.removeEventListener("visibilitychange", refresh);
    });
  });
  return (
    <>
      <Show when={failed()}>
        <p role="alert">{i18n.t("review.unavailable")}</p>
        <Button onClick={refresh}>{i18n.t("review.reload")}</Button>
      </Show>
      <Show when={report()}>{(value) => <OpenCountView report={value()} />}</Show>
    </>
  );
}
