import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "../../lib/utils";

/* shadcn/ui-style button on DriftGuard tokens. */
const buttonVariants = cva(
  "inline-flex min-h-8 cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-control border px-3 text-sm font-medium no-underline transition-colors duration-(--duration-fast) ease-out active:translate-y-px disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "border-border bg-surface text-text hover:border-border-strong hover:bg-surface-2",
        primary: "border-accent bg-accent text-accent-ink hover:bg-accent/85",
        ghost:
          "border-transparent bg-transparent text-text-2 hover:bg-surface-2 hover:text-text",
        /* on the ink header band */
        shell:
          "border-shell-ink/20 bg-transparent text-shell-muted hover:border-shell-ink/40 hover:bg-shell-ink/10 hover:text-shell-ink",
      },
      size: {
        default: "",
        icon: "w-8 px-0",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & { asChild?: boolean };

export function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: ButtonProps) {
  const Comp = asChild ? Slot : "button";
  return (
    <Comp
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  );
}
