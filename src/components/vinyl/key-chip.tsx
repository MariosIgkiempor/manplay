import type { CSSProperties } from "react";
import { camelot, keyName } from "#/lib/musical-key.ts";
import { cn } from "#/lib/utils.ts";
import { keyHue } from "#/lib/vinyl.ts";

/**
 * A key as DJs read it: its Camelot code on a chip coloured by its place on the wheel, so keys
 * that mix well sit in neighbouring colours. The full name ("A minor") is the hover text. Takes
 * the key in rekordbox spelling ("Am"); a key off the wheel shows as it is, uncoloured.
 */
export function KeyChip({
	musicalKey,
	className,
}: {
	musicalKey: string;
	className?: string | undefined;
}) {
	const hue = keyHue(musicalKey);
	return (
		<span
			data-hint={keyName(musicalKey) ?? musicalKey}
			className={cn(
				"inline-block min-w-[2.6em] rounded px-1 text-center font-mono font-semibold text-[0.6875rem] leading-[1.45] tabular-nums",
				hue === null ? "bg-muted text-muted-foreground" : "key-chip",
				className,
			)}
			style={hue === null ? undefined : ({ "--key-hue": hue } as CSSProperties)}
		>
			{camelot(musicalKey) ?? musicalKey}
		</span>
	);
}
