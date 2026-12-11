import { Show, For, createMemo, type JSX } from "solid-js";
import { describeRules } from "../i18n/rules.ts";
import type { RuleList } from "../draft/rules.ts";

export function ElectionRules(props: { rules: RuleList; locale: string }): JSX.Element {
  const copy = createMemo(() => describeRules(props.rules, props.locale));
  return (
    <>
      <Show when={copy().amendments.length > 0}>
        <section data-testid="amendments">
          <h2>{copy().amendmentTitle}</h2>
          <ul>
            <For each={copy().amendments}>{(line) => <li>{line}</li>}</For>
          </ul>
        </section>
      </Show>
      <details open>
        <summary>{copy().heading}</summary>
        <p>{copy().evidence}</p>
        <ol>
          <For each={copy().lines}>{(line) => <li>{line}</li>}</For>
        </ol>
      </details>
    </>
  );
}
