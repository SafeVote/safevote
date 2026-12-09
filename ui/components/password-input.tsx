// A secret field the reader can reveal, for a phone keyboard and a long passphrase.
import { createSignal, splitProps, type ComponentProps, type JSX } from "solid-js";
import { Button } from "./button.tsx";
import { Input } from "./input.tsx";
import { cn } from "./utils.ts";

export type PasswordInputProps = Omit<ComponentProps<"input">, "type"> & {
  /** The visible words of the toggle, such as “Show” and “Hide”. */
  show: string;
  hide: string;
  /** The full names a screen reader hears, such as “Show passphrase”. Each contains its visible word. */
  showLabel: string;
  hideLabel: string;
  /** The `data-testid` of the toggle, for a test that has to press it. */
  toggleTestId?: string;
};

/**
 * A password input with a toggle beside it. The value is never cleared by the
 * toggle, and revealed text is kept out of spelling and capitalisation helpers.
 */
export function PasswordInput(props: PasswordInputProps): JSX.Element {
  const [local, rest] = splitProps(props, [
    "show",
    "hide",
    "showLabel",
    "hideLabel",
    "toggleTestId",
    "class",
  ]);
  const [shown, setShown] = createSignal(false);
  return (
    <div data-slot="password-input" class={cn("flex items-stretch gap-2", local.class)}>
      <Input
        {...rest}
        type={shown() ? "text" : "password"}
        class="flex-1"
        spellcheck={false}
        autocapitalize="off"
        autocorrect="off"
      />
      <Button
        variant="outline"
        class="shrink-0"
        disabled={rest.disabled}
        aria-label={shown() ? local.hideLabel : local.showLabel}
        data-testid={local.toggleTestId}
        onClick={() => setShown(!shown())}
      >
        {shown() ? local.hide : local.show}
      </Button>
    </div>
  );
}
