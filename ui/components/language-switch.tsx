import { For, type JSX } from "solid-js";
import { Button } from "./button.tsx";

interface Props {
  catalogues: Readonly<Record<string, { readonly languageName: string }>>;
  label: string;
  locale: string;
  select: (locale: string) => void;
}

/** Both names stay in their own languages, including for screen readers. */
export function LanguageSwitch(props: Props): JSX.Element {
  return (
    <fieldset class="flex items-center gap-1 border-0 px-0 py-2">
      <legend class="sr-only">{props.label}</legend>
      <For each={Object.entries(props.catalogues)}>
        {([locale, messages]) => (
          <Button
            size="sm"
            class="aria-pressed:underline aria-pressed:underline-offset-4"
            id={"language-" + locale}
            lang={locale}
            aria-pressed={props.locale === locale}
            variant={props.locale === locale ? "secondary" : "ghost"}
            onClick={() => props.select(locale)}
          >
            {messages.languageName}
          </Button>
        )}
      </For>
    </fieldset>
  );
}
