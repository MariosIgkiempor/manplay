import { useId } from "react";
import { RadioChoice } from "#/components/ui/radio.tsx";
import type { StreamedOnLeaving } from "#/lib/api.ts";

const OPTIONS: readonly { value: StreamedOnLeaving; label: string; hint: string }[] = [
	{
		value: "download",
		label: "Download them first",
		hint: "If one fails, this device stays in the library.",
	},
	{
		value: "keepUnplayable",
		label: "Keep them, unplayable",
		hint: "They play again if you rejoin.",
	},
	{
		value: "remove",
		label: "Remove them",
		hint: "Also from playlists and tags. The database is backed up first.",
	},
];

function songs(count: number): string {
	return count === 1 ? "1 song" : `${count.toLocaleString()} songs`;
}

/**
 * What becomes of the songs this device streams, asked where the device leaves the library they
 * play from. Shown only when there are any.
 */
export function StreamedLeaveChoice({
	count,
	value,
	onChange,
}: {
	count: number;
	value: StreamedOnLeaving;
	onChange: (next: StreamedOnLeaving) => void;
}) {
	const name = useId();
	return (
		<fieldset className="mt-3 space-y-1.5">
			<legend className="font-medium text-foreground text-sm">
				What happens to the {songs(count)} this device streams?
			</legend>
			{OPTIONS.map((option) => (
				<RadioChoice
					key={option.value}
					name={name}
					checked={value === option.value}
					onChange={() => onChange(option.value)}
				>
					<span className="block">{option.label}</span>
					<span className="block text-muted-foreground text-xs">{option.hint}</span>
				</RadioChoice>
			))}
		</fieldset>
	);
}
