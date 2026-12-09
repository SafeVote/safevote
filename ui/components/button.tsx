// Adapted from shadcn-solid's Button. See LICENSE.md.
import { Root as ButtonPrimitive } from "@kobalte/core/button";
import { cva, type VariantProps } from "class-variance-authority";
import { splitProps, type ComponentProps, type JSX } from "solid-js";
import { cn } from "./utils.ts";

type Variant = "default" | "secondary" | "destructive" | "danger" | "outline" | "ghost" | "link";
type Size = "default" | "sm" | "lg" | "icon";
type Variants = { variant: Record<Variant, string>; size: Record<Size, string> };

// Colours, heights and the focus ring come from ui/tokens.css. Surface
// stylesheets sit in lower cascade layers, so these classes always apply.
export const buttonVariants: ReturnType<typeof cva<Variants>> = cva<Variants>(
  "inline-flex min-h-(--control-height) cursor-pointer items-center justify-center gap-2 rounded-lg px-4 py-2 text-base leading-snug font-semibold transition-colors focus-visible:outline-(length:--ring-width) focus-visible:outline-offset-(--ring-offset) focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-60 motion-reduce:transition-none",
  {
    variants: {
      variant: {
        default:
          "border border-solid border-primary bg-primary text-primary-foreground hover:border-primary-hover hover:bg-primary-hover",
        secondary: "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        destructive: "bg-destructive text-destructive-foreground hover:bg-destructive-ink",
        danger:
          "border border-solid border-destructive/40 bg-background text-destructive hover:bg-destructive-surface",
        outline: "border border-solid border-primary bg-background text-primary hover:bg-secondary",
        ghost: "bg-transparent text-primary hover:bg-secondary",
        link: "bg-transparent px-0 text-primary underline decoration-1 underline-offset-4 hover:text-primary-hover hover:decoration-2",
      },
      size: {
        default: "",
        sm: "min-h-(--control-height-sm) text-sm",
        lg: "min-h-(--control-height-lg) px-6",
        icon: "size-(--control-height) p-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

export type ButtonProps = ComponentProps<"button"> & VariantProps<typeof buttonVariants>;
export function Button(props: ButtonProps): JSX.Element {
  const [local, rest] = splitProps(props, ["variant", "size", "class"]);
  return (
    <ButtonPrimitive
      data-slot="button"
      type="button"
      class={cn(buttonVariants({ variant: local.variant, size: local.size }), local.class)}
      {...rest}
    />
  );
}
