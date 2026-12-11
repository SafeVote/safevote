import { For, createMemo, type JSX } from "solid-js";
import { describeRules } from "../i18n/rules.ts";
import type { RuleList } from "../draft/rules.ts";

export function ElectionRules(props: { rules: RuleList; locale: string }): JSX.Element {
  const copy = createMemo(() => describeRules(props.rules, props.locale));
  return (
    <details open>
      <summary>{copy().heading}</summary>
      <p>{copy().evidence}</p>
      <ol>
        <For each={copy().lines}>{(line) => <li>{line}</li>}</For>
      </ol>
    </details>
  );
}
