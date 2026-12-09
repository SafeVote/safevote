// The SafeVote masthead: the shield, the name, a surface’s own navigation and
// a badge. Colours come from ui/tokens.css through the utilities below.
import { Show, type JSX } from "solid-js";
import { cn } from "./utils.ts";

/** The SafeVote shield. Decorative: the name beside it is the accessible text. */
export function Shield(props: { class?: string }): JSX.Element {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 38 40"
      fill="none"
      class={cn("h-9.5 w-9 flex-none max-sm:h-8 max-sm:w-7.5", props.class)}
    >
      <path d="M2 7 19 1l17 6v13c0 8-8 14-17 19C10 34 2 28 2 20Z" class="fill-primary" />
      <path
        d="m10 18 6 6 12-13"
        class="stroke-primary-foreground"
        stroke-width="3.6"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  );
}

/**
 * One row on a wide screen. On a narrow one the name and badge share the first
 * row and the navigation takes the second. `class` sets the width and gutters
 * the surface uses for the rest of its page.
 */
export function Masthead(props: {
  name: string;
  badge?: string;
  class?: string;
  children?: JSX.Element;
}): JSX.Element {
  return (
    <header data-slot="masthead" class="border-0 border-b border-solid border-border bg-card">
      <div
        class={cn(
          "flex min-h-18 flex-wrap items-center gap-x-[clamp(1.25rem,5vw,4rem)] max-sm:min-h-0 max-sm:pt-2.5",
          props.class,
        )}
      >
        <div class="flex items-center gap-2 text-2xl font-bold tracking-[-0.035em] max-sm:text-[1.34rem]">
          <Shield />
          {props.name}
        </div>
        <Show when={props.children}>
          <div class="flex self-stretch max-sm:order-last max-sm:basis-full">{props.children}</div>
        </Show>
        <Show when={props.badge}>
          <span class="ms-auto rounded-md bg-badge px-3 py-1 text-xs font-semibold whitespace-nowrap text-badge-foreground">
            {props.badge}
          </span>
        </Show>
      </div>
    </header>
  );
}
