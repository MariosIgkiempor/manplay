import { TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { FileMark, FileOps, FilePath } from "#/components/file-ops.tsx";

/** Reasons the sync reports, in words that say what happened to the file. */
const FRIENDLY: [RegExp, { title: string; detail: string }][] = [
	[
		/^(a file is already at that path|destination path already exists)$/,
		{
			title: "A file is already at the new path",
			detail: "Nothing was overwritten. Remove or rename the file that is there, then sync again.",
		},
	],
	[
		/^source changed since review$/,
		{
			title: "The file changed after the review",
			detail: "Someone edited it there while you were reviewing. Sync again to compare.",
		},
	],
	[
		/^not changed, backup failed/,
		{
			title: "The backup failed, so the file was left alone",
			detail: "Free up space or check access to the backup folder, then sync again.",
		},
	],
];

function friendly(reason: string): { title: string; detail: string | null } {
	const hit = FRIENDLY.find(([re]) => re.test(reason))?.[1];
	return hit ?? { title: reason, detail: null };
}

/** A file that failed, and why. */
export interface Failure {
	path: string;
	reason: string;
}

/** Splits `folder/song.mp3: reason` into its path and its reason. */
function split(message: string): Failure {
	const at = message.search(/\.[A-Za-z0-9]{2,5}: /);
	if (at < 0) {
		return { path: "", reason: message };
	}
	const cut = message.indexOf(": ", at);
	return { path: message.slice(0, cut), reason: message.slice(cut + 2) };
}

/**
 * What failed and why: grouped by reason, each file on a line of its own. `messages` are the
 * sync's `path: reason` lines or failures already split; `total` can be more than them, as the
 * sync caps its list. `children` are each file's parts, its mark and whole path by default; a list
 * of songs gives `<FilePath nameOnly />`.
 */
export function FailureList({
	messages,
	total,
	outcome,
	heading = true,
	children = (
		<>
			<FileMark />
			<FilePath />
		</>
	),
}: {
	messages: readonly (string | Failure)[];
	total: number;
	/** What happened to the files that failed, such as "left unchanged". */
	outcome?: string | undefined;
	/** Show the "N failed" line; a caller that already says so can leave it out. */
	heading?: boolean;
	children?: ReactNode;
}) {
	const groups = new Map<string, { detail: string | null; files: Failure[] }>();
	for (const m of messages) {
		const { path, reason } = typeof m === "string" ? split(m) : m;
		const { title, detail } = friendly(reason);
		const group = groups.get(title) ?? { detail, files: [] };
		group.files.push({ path, reason });
		groups.set(title, group);
	}
	return (
		<section className="space-y-4">
			{heading && (
				<h4 className="flex items-center gap-2 font-medium text-destructive text-sm">
					<TriangleAlert className="size-4 shrink-0" />
					{total.toLocaleString()} failed{outcome ? `, ${outcome}` : ""}
				</h4>
			)}
			{[...groups].map(([title, { detail, files }]) => (
				<div key={title} className="space-y-1.5">
					<div>
						<p className="font-medium text-sm">
							{title} <span className="font-normal text-muted-foreground">· {files.length}</span>
						</p>
						{detail && <p className="text-muted-foreground text-xs">{detail}</p>}
					</div>
					{/* Runs to the edges of the container, whatever padding the caller gave it. */}
					<ul className="-mx-[var(--diff-inset,0px)] divide-y divide-border/60 border-t">
						{files.map(({ path, reason }) => (
							<li
								key={path || reason}
								data-copyable
								data-hint={path || reason}
								className="flex gap-2 break-all px-[var(--diff-inset,0px)] py-1.5 font-mono text-xs leading-snug"
							>
								{/* A line with no path to split off says only what went wrong. */}
								{path === "" ? (
									reason
								) : (
									<FileOps.Row file={{ key: path, op: "fail", path }}>{children}</FileOps.Row>
								)}
							</li>
						))}
					</ul>
				</div>
			))}
			{total > messages.length && (
				<p className="text-muted-foreground text-xs">
					and {(total - messages.length).toLocaleString()} more not listed
				</p>
			)}
		</section>
	);
}
