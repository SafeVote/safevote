// Adapted from the shadcn-solid Card family. See LICENSE.md.
import { splitProps, type Component, type ComponentProps, type JSX } from "solid-js";
import { cn } from "./utils.ts";

type Part = Component<ComponentProps<"div">>;
function part(slot: string, style: string): Part {
  return (props: ComponentProps<"div">): JSX.Element => {
    const [local, rest] = splitProps(props, ["class"]);
    return <div data-slot={slot} class={cn(style, local.class)} {...rest} />;
  };
}
const surface =
  "min-w-0 rounded-2xl border border-solid border-border bg-card text-card-foreground shadow-panel";
/** A raised surface laid out with the header, content and footer slots below. */
export const Card: Part = part("card", cn(surface, "flex flex-col gap-5 py-6"));
/** The same raised surface with even padding, for free-form content. */
export const Panel: Part = part("panel", cn(surface, "p-(--panel-padding)"));
export const CardHeader: Part = part("card-header", "grid items-start gap-1.5 px-6");
export const CardTitle: Part = part("card-title", "text-xl font-semibold leading-tight");
export const CardDescription: Part = part("card-description", "text-base text-muted-foreground");
export const CardContent: Part = part("card-content", "px-6");
export const CardFooter: Part = part("card-footer", "flex flex-wrap items-center gap-3 px-6");
