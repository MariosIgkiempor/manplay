import type { CSSProperties, ReactNode } from "react";
import { AlbumArt } from "#/components/album-art.tsx";
import { cn } from "#/lib/utils.ts";
import { type RecordLabel, TONE_COLOR } from "#/lib/vinyl.ts";

/**
 * A record seen from above: lacquer and grooves, its label in a tone or a song's cover, and a
 * light mark on the label so a turning record reads as turning. Size it with `className`. A span,
 * so a small one can turn inside a line of text.
 */
export function Disc({
	label = "cut",
	spin = false,
	className,
	style,
	children,
}: {
	label?: RecordLabel;
	/** Turn at 33⅓ rpm; still under Reduce Motion. */
	spin?: boolean;
	className?: string | undefined;
	style?: CSSProperties;
	/** Drawn over the label, e.g. a figure or a tick. */
	children?: ReactNode;
}) {
	const cover = typeof label === "object" ? label.cover : null;
	const tone = typeof label === "object" ? null : TONE_COLOR[label];
	return (
		<span
			aria-hidden="true"
			className={cn("disc", spin && "disc-spin", className)}
			style={{ ...(tone !== null && { "--disc-label": tone }), ...style } as CSSProperties}
		>
			{cover !== null && (
				<>
					<AlbumArt
						trackId={cover}
						className="absolute inset-[var(--disc-cover,20%)] rounded-full"
					/>
					<span className="absolute inset-[48.5%] rounded-full bg-well" />
				</>
			)}
			<span className="absolute top-[24%] left-1/2 h-[8%] w-[2.5%] min-w-px -translate-x-1/2 rounded-full bg-white/50" />
			{children && <span className="absolute inset-0 grid place-items-center">{children}</span>}
		</span>
	);
}
