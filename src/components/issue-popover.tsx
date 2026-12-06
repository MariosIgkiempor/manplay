import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { TriangleAlert, Wrench } from "lucide-react";
import { useId, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { cardFor, type IssueIndex, type PlaceDefaults } from "#/lib/audit.ts";
import { useAuditPlace } from "#/lib/queries.ts";

interface Props {
	path: string;
	isDir: boolean;
	health: IssueIndex;
	fixing: boolean;
	/** Fixes the fixable files at or under these paths (after asking the user). */
	onFix: (scopes: string[]) => unknown;
	open: boolean;
	onOpenChange: (open: boolean) => void;
}

const popup = "z-50 w-72 p-3 text-sm";

/** Warning icon that opens a card: what is wrong here, and how to fix it. */
export function IssuePopover({ path, isDir, health, fixing, onFix, open, onOpenChange }: Props) {
	const card = cardFor(path, isDir, health);
	if (card === null) {
		return null;
	}
	return (
		<Popover open={open} onOpenChange={onOpenChange}>
			<PopoverTrigger
				aria-label="Show issues"
				className="flex shrink-0 items-center gap-1 rounded-md px-1 text-warning text-xs hover:bg-warning/15"
				onClick={(ev) => ev.stopPropagation()}
				onDoubleClick={(ev) => ev.stopPropagation()}
				onMouseDown={(ev) => ev.stopPropagation()}
			>
				<TriangleAlert className="size-3.5" />
				{isDir && health.folders.get(path)?.count}
			</PopoverTrigger>
			{/* The card lives inside the pane in the React tree; keep its keys (Enter, typing) to itself. */}
			<GrowPopup overlap={20} className={popup} onKeyDown={(ev) => ev.stopPropagation()}>
				<div className="space-y-2">
					{card.title && <p className="font-medium">{card.title}</p>}
					<ul className="space-y-1 text-muted-foreground text-xs">
						{card.lines.map((l) => (
							<li key={l}>• {l}</li>
						))}
					</ul>
					{card.fixable > 0 && (
						<FormFooter>
							<Button size="sm" disabled={fixing} onClick={() => onFix([path])}>
								<Wrench />
								{fixing ? "Fixing…" : card.fixLabel}
							</Button>
						</FormFooter>
					)}
					{card.form && (
						<PlaceForm path={path} defaults={card.form} onDone={() => onOpenChange(false)} />
					)}
				</div>
			</GrowPopup>
		</Popover>
	);
}

/** Asks for the artist and album of a song that cannot be filed on its own, then files it. */
function PlaceForm({
	path,
	defaults,
	onDone,
}: {
	path: string;
	defaults: PlaceDefaults;
	onDone: () => void;
}) {
	const [artist, setArtist] = useState(defaults.artist ?? "");
	const [album, setAlbum] = useState(defaults.album ?? "");
	const place = useAuditPlace();
	const ready = artist.trim() !== "" && album.trim() !== "";
	// The button sits on the frame under the well, outside the form's own element.
	const formId = useId();
	return (
		<form
			id={formId}
			className="space-y-2 border-t pt-2"
			onSubmit={(ev) => {
				ev.preventDefault();
				place.mutate({ path, artist, album }, { onSuccess: onDone });
			}}
		>
			<p className="text-xs">Where does this song go?</p>
			<Input
				autoFocus={defaults.artist === null}
				value={artist}
				placeholder="Artist"
				aria-label="Artist"
				onChange={(ev) => setArtist(ev.target.value)}
			/>
			<Input
				autoFocus={defaults.artist !== null}
				value={album}
				placeholder="Album"
				aria-label="Album"
				onChange={(ev) => setAlbum(ev.target.value)}
			/>
			<FormFooter status={place.isError ? String(place.error) : undefined} warn>
				<Button type="submit" form={formId} size="sm" disabled={!ready || place.isPending}>
					{place.isPending ? "Moving…" : "Create folder and move"}
				</Button>
			</FormFooter>
		</form>
	);
}
