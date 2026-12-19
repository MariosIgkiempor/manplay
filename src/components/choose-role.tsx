import { Archive, ArchiveRestore, ChevronRight, Users } from "lucide-react";
import { type ReactNode, useState } from "react";
import { OneWayFacts } from "#/components/backup-view.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { RestoreLibrary } from "#/components/restore.tsx";
import { Group } from "#/components/screen.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useChooseBackup, useDevice, useLibraryHome, useRestore } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

function Use({
	icon,
	title,
	what,
	facts,
	disabled,
	onClick,
}: {
	icon: ReactNode;
	title: string;
	what: string;
	facts: ReactNode;
	disabled: boolean;
	onClick: () => void;
}) {
	return (
		<button
			type="button"
			disabled={disabled}
			onClick={onClick}
			className={cn(
				PAGE_SIDES,
				"flex w-full items-center gap-3 py-3.5 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:bg-muted/50 disabled:opacity-50",
			)}
		>
			<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary [&_svg]:size-4">
				{icon}
			</span>
			<span className="min-w-0 flex-1 space-y-1">
				<span className="block font-medium text-sm">{title}</span>
				<span className="block text-muted-foreground text-xs">{what}</span>
				{facts}
			</span>
			<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
		</button>
	);
}

/** What sharing does for the user as they are: in the library `current`, or out of it. */
function shareText(current: string | null, rejoining: boolean): string {
	if (current !== null) {
		return `You are in ${current} already. Leave it first to use this folder.`;
	}
	return rejoining
		? "Gets what other members changed since the Backup, and shares your edits again."
		: "Your other computers join it and keep the same songs, playlists and tags.";
}

/**
 * What a folder added without a use is for, e.g. one added by an older version. Nothing is read
 * from it or written to it until this is answered; the answer gives it its role, which the page
 * then shows.
 */
export function ChooseRole({
	target,
	onShare,
	startAt = "ask",
}: {
	target: SyncTarget;
	/** Opens `JoinLibraryDialog`, which outlives this once the library gives the folder its role. */
	onShare: () => void;
	/** `restore` when the user came here to restore a library. */
	startAt?: "ask" | "restore";
}) {
	const [restoring, setRestoring] = useState(startAt === "restore");
	const restore = useRestore().data;
	const backUp = useChooseBackup();
	// A device that streams every song has no files to copy.
	const hasSongFiles = useDevice().songs === "folder";
	const home = useLibraryHome().data;
	const inLibrary = home !== undefined && home.kind !== "none";
	const rejoin = restore?.rejoin?.targetId === target.id ? restore.rejoin : null;
	if (restoring || restore?.restore?.targetId === target.id) {
		return <RestoreLibrary target={target} onCancel={() => setRestoring(false)} />;
	}
	return (
		<Group
			title={`What is ${targetShortName(target)} for?`}
			description="Nothing is copied until you choose."
		>
			{hasSongFiles && (
				<Use
					icon={<Archive />}
					title="Back up this device"
					what="Keeps a copy of your songs, playlists and tags there, on its own."
					facts={<OneWayFacts />}
					disabled={backUp.isPending}
					onClick={() => backUp.mutate(target.id)}
				/>
			)}
			<Use
				icon={<Users />}
				title={rejoin ? `Rejoin ${rejoin.name ?? "your shared library"}` : "Share a library"}
				what={shareText(inLibrary ? (home.name ?? "a shared library") : null, rejoin !== null)}
				facts={
					<Facts>
						<Fact tone="sent">Every member reads and changes it</Fact>
					</Facts>
				}
				disabled={backUp.isPending || home === undefined || inLibrary}
				onClick={onShare}
			/>
			{hasSongFiles && (
				<Use
					icon={<ArchiveRestore />}
					title="Restore from a Backup"
					what="Brings back the library a device backed up there."
					facts={
						<Facts>
							<Fact tone="kept">The Backup stays as it is</Fact>
						</Facts>
					}
					disabled={backUp.isPending}
					onClick={() => setRestoring(true)}
				/>
			)}
			{backUp.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(backUp.error)}</ErrorLine>
			)}
		</Group>
	);
}
