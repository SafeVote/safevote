// Adapted from shadcn-solid's TextFieldInput for standalone native labels and file imports.
import { splitProps, type ComponentProps } from "solid-js";
import { cn } from "./utils.ts";

export function Input(props: ComponentProps<"input">) {
  const [local, rest] = splitProps(props, ["class"]);
  return (
    <input
      data-slot="input"
      class={cn(
        "min-h-11 w-full min-w-0 rounded-lg border border-solid border-input bg-background px-3 py-2 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60 aria-invalid:border-destructive",
        local.class,
      )}
      {...rest}
    />
  );
}
