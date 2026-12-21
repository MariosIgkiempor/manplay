import { Archive, ArchiveRestore, Users } from "lucide-react";
import { useState } from "react";
import { NOT_ENCRYPTED } from "#/components/backup-view.tsx";
import { OptionRow } from "#/components/option-row.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { RestoreLibrary } from "#/components/restore.tsx";
import { Group } from "#/components/screen.tsx";
import { type SyncTarget, targetShortName } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useChooseBackup, useDevice, useLibraryHome, useRestore } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

/** What sharing does for the user as they are: in the library `current`, or out of it. */
const shareText = (current: string | null): string =>
	current === null
		? "Every member reads and changes it."
		: `You are in ${current} already. Leave it first to use this folder.`;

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
		<Group title={`What is ${targetShortName(target)} for?`}>
			{hasSongFiles && (
				<OptionRow
					className="py-3.5"
					disabled={backUp.isPending}
					onClick={() => backUp.mutate(target.id)}
				>
					<OptionRow.Mark>
						<Archive />
					</OptionRow.Mark>
					<OptionRow.Text wrap title="Back up this device">
						{NOT_ENCRYPTED}
					</OptionRow.Text>
					<OptionRow.Chevron />
				</OptionRow>
			)}
			<OptionRow
				className="py-3.5"
				disabled={backUp.isPending || home === undefined || inLibrary}
				onClick={onShare}
			>
				<OptionRow.Mark>
					<Users />
				</OptionRow.Mark>
				<OptionRow.Text
					wrap
					title={rejoin ? `Rejoin ${rejoin.name ?? "your shared library"}` : "Share a library"}
				>
					{shareText(inLibrary ? (home.name ?? "a shared library") : null)}
				</OptionRow.Text>
				<OptionRow.Chevron />
			</OptionRow>
			{hasSongFiles && (
				<OptionRow
					className="py-3.5"
					disabled={backUp.isPending}
					onClick={() => setRestoring(true)}
				>
					<OptionRow.Mark>
						<ArchiveRestore />
					</OptionRow.Mark>
					<OptionRow.Text wrap title="Restore from a Backup" />
					<OptionRow.Chevron />
				</OptionRow>
			)}
			{backUp.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(backUp.error)}</ErrorLine>
			)}
		</Group>
	);
}
