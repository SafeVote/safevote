// Adapted from the shadcn-solid Card family. See LICENSE.md.
import { splitProps, type ComponentProps } from "solid-js";
import { cn } from "./utils.ts";

function part(slot: string, style: string) {
  return (props: ComponentProps<"div">) => {
    const [local, rest] = splitProps(props, ["class"]);
    return <div data-slot={slot} class={cn(style, local.class)} {...rest} />;
  };
}
export const Card = part(
  "card",
  "flex flex-col gap-5 rounded-2xl border border-solid border-border bg-card py-6 text-card-foreground shadow-sm",
);
export const CardHeader = part("card-header", "grid items-start gap-1.5 px-6");
export const CardTitle = part("card-title", "text-xl font-semibold leading-tight");
export const CardDescription = part("card-description", "text-base text-muted-foreground");
export const CardContent = part("card-content", "px-6");
export const CardFooter = part("card-footer", "flex flex-wrap items-center gap-3 px-6");
