import type { SidecarAction } from "#/lib/sync-choices.ts";

/** The first files listed when the row is opened; the rest are counted. */
const LISTED = 50;

const count = (n: number) => n.toLocaleString();

/**
 * One row for every macOS `._` file the review found, on the destination and in the library:
 * one tick removes them all, each backed up first. Opening it lists them.
 */
export function SyncSidecars({
	sidecars,
	destination,
	picked,
	onPick,
}: {
	sidecars: readonly SidecarAction[];
	/** The destination's short name. */
	destination: string;
	picked: (a: SidecarAction) => boolean;
	/** Ticks (or unticks) every one of them. */
	onPick: (on: boolean) => void;
}) {
	if (sidecars.length === 0) {
		return null;
	}
	const there = sidecars.filter((a) => a.place === "destination").length;
	const here = sidecars.length - there;
	const where = [
		...(there > 0 ? [`${count(there)} on ${destination}`] : []),
		...(here > 0 ? [`${count(here)} in your library`] : []),
	].join(" · ");
	const on = sidecars.every(picked);
	return (
		<div className="mx-[var(--diff-inset)] mb-3 rounded-md border px-3 py-2 text-xs">
			<label
				className="flex cursor-pointer flex-wrap items-center gap-x-2 gap-y-1"
				data-hint="Files macOS leaves beside songs and folders on disks like exFAT. They hold no music."
			>
				<input
					type="checkbox"
					className="size-4 shrink-0 accent-primary"
					checked={on}
					onChange={(e) => onPick(e.target.checked)}
				/>
				<span>
					Remove {count(sidecars.length)} macOS <span className="font-mono">._</span>{" "}
					{sidecars.length === 1 ? "file" : "files"} (backed up first)
				</span>
				<span className="ml-auto text-muted-foreground tabular-nums">{where}</span>
			</label>
			<details className="mt-1">
				<summary className="cursor-pointer text-muted-foreground">Show them</summary>
				<ul className="mt-2 space-y-0.5 font-mono">
					{sidecars.slice(0, LISTED).map((a) => (
						<li key={a.id} className="break-all">
							{a.place === "library" ? "Library: " : ""}
							{a.rel.join("/")}
						</li>
					))}
					{sidecars.length > LISTED && <li>…and {count(sidecars.length - LISTED)} more</li>}
				</ul>
			</details>
		</div>
	);
}
