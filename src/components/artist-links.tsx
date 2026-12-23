import { Mic2 } from "lucide-react";
import * as React from "react";
import { useDetailNav } from "#/context/detail-context.ts";
import { splitNames } from "#/lib/names.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Artist credit as one link per name, so an album or song by `A; B` opens either artist.
 * An empty credit renders nothing.
 */
export function ArtistLinks({
	artist,
	className,
	icon = false,
}: {
	artist: string;
	className?: string;
	/** Lead with the artist icon, where neighbouring figures have icons too. */
	icon?: boolean;
}) {
	const go = useDetailNav();
	const names = splitNames(artist);
	if (names.length === 0) {
		return null;
	}
	const links = names.map((name, i) => (
		<React.Fragment key={name}>
			{i > 0 && ", "}
			<button
				type="button"
				className={cn(
					"touch-target inline-flex max-w-full align-bottom hover:text-foreground hover:underline",
					className,
				)}
				onClick={() => go({ kind: "artist", name })}
			>
				{/* Cut here, not on the button: that would clip what a finger can hit. */}
				<span className="truncate">{name}</span>
			</button>
		</React.Fragment>
	));
	if (!icon) {
		return (
			<span className="touch-line min-w-0 truncate" data-hint={names.join(", ")}>
				{links}
			</span>
		);
	}
	return (
		<span className="flex min-w-0 items-center gap-1" data-hint={names.join(", ")}>
			<Mic2 aria-hidden="true" className="size-3 shrink-0 opacity-60" />
			<span className="touch-line min-w-0 truncate">{links}</span>
		</span>
	);
}
