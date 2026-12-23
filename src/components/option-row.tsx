import { type PartProps, type RenderProp, renderElement } from "@ui-sdk/react/primitive";
import { ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * One choice in a list of them, as a whole row to press: a mark, a title with a line under it,
 * and what ends it (a figure, the chevron).
 *
 * ```tsx
 * <OptionRow render={<Link to="/backups/add" />}>
 *   <BrandIcon brand="cloudflare" className="size-9" />
 *   <OptionRow.Text title="Cloudflare R2">A bucket you own</OptionRow.Text>
 *   <OptionRow.Chevron />
 * </OptionRow>
 * ```
 *
 * A button unless `render` gives a link; as tall as a finger needs on a phone.
 */
export function OptionRow({
	className,
	render,
	...props
}: Omit<PartProps<"button">, "className"> & { className?: string; render?: RenderProp }) {
	return renderElement(
		"button",
		{
			...(render === undefined && { type: "button" }),
			...props,
			className: cn(
				PAGE_SIDES,
				"flex w-full items-center gap-3 py-3 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 active:bg-muted/50 disabled:opacity-50 max-sm:min-h-12",
				className,
			),
		},
		render,
	);
}

/**
 * An icon on a tile at the start. A logo that is a tile already (`BrandIcon`) goes in as it is.
 */
function Mark({
	className,
	style,
	children,
}: {
	className?: string | undefined;
	style?: CSSProperties | undefined;
	children: ReactNode;
}) {
	return (
		<span
			style={style}
			className={cn(
				"grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary-ink [&_svg]:size-4",
				className,
			)}
		>
			{children}
		</span>
	);
}

/** The title, and under it what the title does not say (`children`). */
function Text({
	title,
	className,
	wrap = false,
	children,
}: {
	title: ReactNode;
	/** For the title, e.g. `font-normal` in a list of plain names. */
	className?: string | undefined;
	/** Both lines shown whole, for a line that must be read in full: who can read what is there. */
	wrap?: boolean;
	children?: ReactNode;
}) {
	return (
		<span className={cn("min-w-0 flex-1", wrap && "space-y-1")}>
			<span className={cn("block font-medium text-sm", !wrap && "truncate", className)}>
				{title}
			</span>
			{children && (
				<span className={cn("block text-muted-foreground text-xs", !wrap && "truncate")}>
					{children}
				</span>
			)}
		</span>
	);
}

/** The end of a row that opens something. */
function Chevron({ className }: { className?: string | undefined }) {
	return (
		<ChevronRight
			aria-hidden="true"
			className={cn("size-4 shrink-0 text-muted-foreground", className)}
		/>
	);
}

OptionRow.Mark = Mark;
OptionRow.Text = Text;
OptionRow.Chevron = Chevron;
