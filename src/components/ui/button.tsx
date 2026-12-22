import { Button as ButtonPrimitive } from "@ui-sdk/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import type {
	ComponentProps,
	CSSProperties,
	MouseEvent,
	MouseEventHandler,
	ReactNode,
} from "react";
import { cn } from "#/lib/utils.ts";

/**
 * On a touch screen the small sizes grow a step, and every button takes presses 44px each
 * way, the least a finger hits reliably, from a box centred on it that is not drawn.
 */
const buttonVariants = cva(
	"group/button relative pointer-coarse:after:absolute pointer-coarse:after:top-1/2 pointer-coarse:after:left-1/2 pointer-coarse:after:h-11 pointer-coarse:after:w-[max(100%,2.75rem)] pointer-coarse:after:-translate-1/2 inline-flex shrink-0 items-center justify-center rounded-lg border border-transparent bg-clip-padding text-sm font-medium whitespace-nowrap press-squash outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive aria-invalid:ring-3 aria-invalid:ring-destructive/20 dark:aria-invalid:border-destructive/50 dark:aria-invalid:ring-destructive/40 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
	{
		variants: {
			variant: {
				default: "bg-primary text-primary-foreground hover:bg-primary/80",
				outline:
					"border-border bg-background hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:border-input dark:bg-input/30 dark:hover:bg-input/50",
				secondary:
					"bg-secondary text-secondary-foreground hover:bg-[color-mix(in_oklch,var(--secondary),var(--foreground)_5%)] aria-expanded:bg-secondary aria-expanded:text-secondary-foreground",
				ghost:
					"hover:bg-muted hover:text-foreground aria-expanded:bg-muted aria-expanded:text-foreground dark:hover:bg-muted/50",
				"destructive-outline":
					"border-destructive/40 bg-background text-destructive hover:bg-destructive/10 dark:bg-input/30",
				destructive:
					"bg-destructive/10 text-destructive hover:bg-destructive/20 focus-visible:border-destructive/40 focus-visible:ring-destructive/20 dark:bg-destructive/20 dark:hover:bg-destructive/30 dark:focus-visible:ring-destructive/40",
				link: "text-primary underline-offset-4 hover:underline",
			},
			size: {
				default:
					"h-8 pointer-coarse:min-h-10 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
				xs: "h-6 pointer-coarse:min-h-8 gap-1 rounded-[min(var(--radius-md),10px)] px-2 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3",
				sm: "h-7 pointer-coarse:min-h-9 gap-1 rounded-[min(var(--radius-md),12px)] px-2.5 text-xs in-data-[slot=button-group]:rounded-lg has-data-[icon=inline-end]:pr-1.5 has-data-[icon=inline-start]:pl-1.5 [&_svg:not([class*='size-'])]:size-3.5",
				lg: "h-9 gap-1.5 px-2.5 has-data-[icon=inline-end]:pr-2 has-data-[icon=inline-start]:pl-2",
				icon: "size-8 pointer-coarse:min-h-10 pointer-coarse:min-w-10",
				"icon-xs":
					"size-6 pointer-coarse:min-h-8 pointer-coarse:min-w-8 rounded-[min(var(--radius-md),10px)] in-data-[slot=button-group]:rounded-lg [&_svg:not([class*='size-'])]:size-3",
				"icon-sm":
					"size-7 pointer-coarse:min-h-9 pointer-coarse:min-w-9 rounded-[min(var(--radius-md),12px)] in-data-[slot=button-group]:rounded-lg",
				"icon-lg": "size-9",
			},
		},
		defaultVariants: {
			variant: "default",
			size: "default",
		},
	},
);

type ButtonProps = Omit<
	ComponentProps<typeof ButtonPrimitive>,
	"onClick" | "className" | "style" | "disabled" | "children"
> &
	VariantProps<typeof buttonVariants> & {
		className?: string | undefined;
		style?: CSSProperties | undefined;
		disabled?: boolean | undefined;
		children?: ReactNode;
		onClick?: MouseEventHandler<HTMLElement> | undefined;
	};

function Button({
	className,
	variant = "default",
	size = "default",
	disabled = false,
	style,
	onClick,
	...props
}: ButtonProps) {
	return (
		<ButtonPrimitive
			data-slot="button"
			data-variant={variant}
			className={cn(buttonVariants({ variant, size, className }))}
			disabled={disabled}
			{...(style === undefined ? {} : { style })}
			{...props}
			// A handler that returns a Promise would make UI SDK hold the button pending until it
			// settles; the app shows its own busy states, so a press stays a plain press.
			{...(onClick === undefined
				? {}
				: {
						onClick: (event: MouseEvent<HTMLElement>) => {
							onClick(event);
						},
					})}
		/>
	);
}

export { Button, buttonVariants };
