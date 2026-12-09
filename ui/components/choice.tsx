// One option of a ballot question. The whole row is the label of a native
// radio button, so the target is as wide as the question.
import { splitProps, type ComponentProps, type JSX } from "solid-js";
import { cn } from "./utils.ts";

export type ChoiceProps = Omit<ComponentProps<"input">, "type">;
export function Choice(props: ChoiceProps): JSX.Element {
  const [local, rest] = splitProps(props, ["class", "children"]);
  return (
    <label
      data-slot="choice"
      class={cn(
        // A selected row changes weight and border as well as colour.
        "flex min-h-(--choice-height) cursor-pointer items-center gap-3.5 rounded-lg border border-solid border-input bg-background px-4 py-3 leading-snug has-checked:border-primary has-checked:bg-secondary has-checked:font-semibold has-checked:shadow-[inset_0_0_0_1px_var(--color-primary)] has-focus-visible:outline-(length:--ring-width) has-focus-visible:outline-offset-(--ring-offset) has-focus-visible:outline-ring has-disabled:cursor-not-allowed has-disabled:opacity-60",
        local.class,
      )}
    >
      {/* The row shows the focus ring, so the radio button does not repeat it. */}
      <input type="radio" class="focus-visible:outline-none" {...rest} />
      <span>{local.children}</span>
    </label>
  );
}
