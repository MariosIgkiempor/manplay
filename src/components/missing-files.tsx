import { FileX, Trash2 } from "lucide-react";
import { fileMenuEntries } from "#/components/file-menu.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { ErrorLine } from "#/components/page.tsx";
import {
	PanelActions,
	PanelIntro,
	PROBLEM_ROW,
	ProblemList,
	ProblemsCleared,
	ProblemText,
} from "#/components/problem-panel.tsx";
import { Song } from "#/components/song.tsx";
import { StatusNotice } from "#/components/status-notice.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { PanelBarTitle } from "#/context/panel-bar.tsx";
import { countOf, timeAgo } from "#/lib/format.ts";
import { baseName } from "#/lib/fs-path.ts";
import { useLibraryStatus, useMissingTracks, useRemoveMissing } from "#/lib/queries.ts";

/** Status bar notice: files vanished from disk. Hidden when nothing is missing. */
export function MissingIndicator({ onClick }: { onClick: () => void }) {
	const missing = useLibraryStatus().data?.missing ?? 0;
	if (missing === 0) {
		return null;
	}
	return (
		<StatusNotice
			icon={<FileX />}
			onClick={onClick}
			data-hint={`${countOf(missing, "file")} missing from disk. Show them.`}
			aria-label={`${missing.toLocaleString()} missing ${missing === 1 ? "file" : "files"}`}
		>
			{missing.toLocaleString()} missing
		</StatusNotice>
	);
}

/** As many as fill the tallest card. */
const MOST_WAITING_ROWS = 12;

/** Room for the rows being read, so a card open around them does not jump taller as they arrive. */
function RowsBeingRead({ count }: { count: number }) {
	return Array.from({ length: Math.min(count, MOST_WAITING_ROWS) }, (_, i) => (
		<li
			// biome-ignore lint/suspicious/noArrayIndexKey: identical rows; their place is their identity
			key={i}
			aria-hidden
			className={"flex h-[4.9rem] animate-pulse px-3 py-2.5 motion-reduce:animate-none"}
		>
			<div className="min-w-0 flex-1 space-y-2">
				<div className="h-3 w-2/5 rounded bg-muted" />
				<div className="h-2.5 w-28 rounded bg-muted/70" />
			</div>
		</li>
	));
}

function MissingList({ count }: { count: number }) {
	const missing = useMissingTracks(true);
	if (missing.isError) {
		return <ErrorLine>{String(missing.error)}</ErrorLine>;
	}
	const now = Date.now() / 1000;
	return (
		<ProblemList title={`${count.toLocaleString()} missing ${count === 1 ? "file" : "files"}`}>
			{missing.isPending && <RowsBeingRead count={count} />}
			{missing.data?.map((t) => (
				<RowMenu
					key={t.id}
					label={t.title}
					render={<li />}
					className={PROBLEM_ROW}
					items={fileMenuEntries(t.path, { onDisk: false })}
				>
					<ProblemText
						where={t.artist === "" && t.album === "" ? baseName(t.path) : undefined}
						hint={t.path}
						notes={[
							{
								text:
									t.removedAt <= now
										? "Removed on the next sync"
										: `Removed ${timeAgo(t.removedAt)}`,
								tone: "warning",
							},
						]}
					>
						<Song song={t}>
							<Song.Names>
								<Song.Title hint={t.path} />
								<Song.Credit className="mt-0.5" />
							</Song.Names>
						</Song>
					</ProblemText>
				</RowMenu>
			))}
		</ProblemList>
	);
}

function MissingBody({ onEmpty }: { onEmpty: () => void }) {
	const status = useLibraryStatus().data;
	const remove = useRemoveMissing();
	if (!status || status.missing === 0) {
		return <ProblemsCleared title="Nothing is missing" />;
	}
	return (
		<div className="space-y-4">
			<PanelIntro>
				Hidden until their files come back, and removed from the library after {status.graceDays}{" "}
				days.
			</PanelIntro>
			<PanelActions>
				<ConfirmButton
					variant="outline"
					size="sm"
					disabled={remove.isPending}
					destructive
					confirmLabel={`Remove ${countOf(status.missing, "missing song")}`}
					consequence="Removed from the library and, with the next sync, from your Remote Library."
					onConfirm={() => remove.mutate(undefined, { onSuccess: onEmpty })}
				>
					<Trash2 />
					Remove now
				</ConfirmButton>
			</PanelActions>
			{remove.isError && <ErrorLine>{String(remove.error)}</ErrorLine>}
			<MissingList count={status.missing} />
		</div>
	);
}

/** The side panel listing the missing files, with when each goes. Closes once none are left. */
export function MissingPanel() {
	const { close } = useDetail();
	return (
		<>
			<PanelBarTitle>Missing files</PanelBarTitle>
			<MissingBody onEmpty={close} />
		</>
	);
}
