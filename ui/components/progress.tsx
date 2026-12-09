// What the page is doing right now, as a toast that stays in view however
// far the reader has scrolled.
import { Show, splitProps, type ComponentProps, type JSX } from "solid-js";

export type ProgressProps = Omit<ComponentProps<"output">, "children"> & {
  /** The work in progress. Empty when the page is idle. */
  message: string;
};
/**
 * The output stays in the page while idle, so a screen reader announces each
 * new message. Only the toast inside it comes and goes. Set the message, then
 * await `painted()` from ui/paint.ts before starting the work it names.
 */
export function Progress(props: ProgressProps): JSX.Element {
  const [local, rest] = splitProps(props, ["message"]);
  return (
    <output data-slot="progress" aria-live="polite" {...rest}>
      <Show when={local.message}>
        <span class="fixed inset-x-3 bottom-[max(1rem,env(safe-area-inset-bottom))] z-2 mx-auto flex w-fit max-w-[calc(100%-1.5rem)] items-center gap-2.5 rounded-lg bg-inverse px-4 py-2.5 leading-[1.35] font-semibold text-inverse-foreground forced-colors:border forced-colors:border-solid forced-colors:border-[CanvasText]">
          {/* The ring turns on the compositor, so it keeps moving while a check runs. */}
          <span
            aria-hidden="true"
            class="size-[1.05em] flex-none animate-spin rounded-full border-2 border-solid border-inverse-accent border-s-transparent"
          />
          <span>{local.message}</span>
        </span>
      </Show>
    </output>
  );
}
