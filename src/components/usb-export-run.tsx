import { Check } from "lucide-react";
import { FailureList } from "#/components/failure-list.tsx";
import { FileMark, FilePath } from "#/components/file-ops.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Progress } from "#/components/progress.tsx";
import type { UsbDrive, UsbExportProgress, UsbExportReport, UsbOutputs } from "#/lib/api.ts";
import { plural } from "#/lib/export-selection.ts";
import { formatBytes } from "#/lib/format.ts";
import { useLibraryHome } from "#/lib/queries.ts";
import { exportSteps, outputProblems, outputResults } from "#/lib/usb-outputs.ts";
import { useUsbExportProgress } from "#/lib/use-usb-export.ts";
import { cn } from "#/lib/utils.ts";

/** The line and bar under the step that is running: how far it is, or just that it is working. */
function StepProgress({ progress }: { progress: UsbExportProgress | null }) {
	return (
		<Progress of={progress}>
			<Progress.Line>
				<Progress.Current>{progress === null ? "Reading the drive…" : "Working…"}</Progress.Current>
				<Progress.Counts counting="current" />
			</Progress.Line>
			<Progress.Bar />
		</Progress>
	);
}

/** What an export does, in order, with the current step's progress. */
export function ExportSteps({ outputs }: { outputs: UsbOutputs }) {
	const progress = useUsbExportProgress();
	const all = exportSteps(outputs, useLibraryHome().data?.kind === "target");
	// Before the first report the drive is being read, which is part of the first step.
	const at = progress ? all.findIndex(([p]) => p === progress.phase) : 0;
	return (
		<ol className="space-y-3" aria-live="polite">
			{all.map(([phase, label], i) => {
				const done = i < at;
				const current = i === at;
				return (
					<li key={phase} className="flex gap-3">
						<span
							className={cn(
								"mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border text-xs",
								done && "border-transparent bg-primary text-primary-foreground",
								current && "border-primary text-primary",
								!done && !current && "text-muted-foreground",
							)}
						>
							{done ? <Check className="size-3" /> : i + 1}
						</span>
						<div className="min-w-0 flex-1 space-y-1.5">
							<p className={cn("text-sm", !done && !current && "text-muted-foreground")}>{label}</p>
							{current && <StepProgress progress={progress} />}
						</div>
					</li>
				);
			})}
		</ol>
	);
}

/** What a finished export did. */
export function ExportSummary({ report, drive }: { report: UsbExportReport; drive: UsbDrive }) {
	return (
		<div className="space-y-4">
			<div className="flex items-start gap-3">
				<span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-success/15 text-success">
					<Check className="size-5" />
				</span>
				<div className="min-w-0">
					<p className="font-medium">
						{plural(report.playlists, "playlist")} on {drive.name}
					</p>
					<p className="text-muted-foreground text-sm">
						{plural(report.libraryTracks, "song")} in the drive's library now
					</p>
				</div>
			</div>
			<dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 border-hairline border-y py-3 text-sm">
				<dt className="text-muted-foreground">Copied</dt>
				<dd className="tabular-nums">
					{plural(report.copied, "song")}, {formatBytes(report.bytesCopied)}
				</dd>
				{report.playlistsRemoved > 0 && (
					<>
						<dt className="text-muted-foreground">Removed</dt>
						<dd className="tabular-nums">
							{plural(report.playlistsRemoved, "playlist or folder", "playlists and folders")}
						</dd>
					</>
				)}
				{report.songsDeleted > 0 && (
					<>
						<dt className="text-muted-foreground">Deleted</dt>
						<dd className="tabular-nums">
							{plural(report.songsDeleted, "song")}, {formatBytes(report.bytesFreed)} freed
						</dd>
					</>
				)}
				<dt className="text-muted-foreground">Already there</dt>
				<dd className="tabular-nums">{plural(report.alreadyThere, "song")}</dd>
				{report.analyzed > 0 && (
					<>
						<dt className="text-muted-foreground">Analyzed</dt>
						<dd className="tabular-nums">{plural(report.analyzed, "song")}</dd>
					</>
				)}
				{report.regridded > 0 && (
					<>
						<dt className="text-muted-foreground">Grids updated</dt>
						<dd className="tabular-nums">{plural(report.regridded, "song")}</dd>
					</>
				)}
				{outputResults(report).map((result) => (
					<div key={result.label} className="contents">
						<dt className="text-muted-foreground">{result.label}</dt>
						<dd className="tabular-nums">{result.text}</dd>
					</div>
				))}
				{report.backup && (
					<>
						<dt className="text-muted-foreground">Previous library</dt>
						<dd className="min-w-0 truncate" data-hint={report.backup}>
							<code className="text-xs">{report.backup}</code>
						</dd>
					</>
				)}
			</dl>
			{outputProblems(report).map((problem) => (
				<ErrorLine key={problem}>{problem}</ErrorLine>
			))}
			{report.failed.length > 0 && (
				<div className="space-y-1">
					<p className="font-medium text-destructive text-sm">
						{plural(report.failed.length, "song")} not exported
					</p>
					<FailureList
						messages={report.failed.map((f) => ({ path: f.path, reason: f.error }))}
						total={report.failed.length}
						heading={false}
					>
						<FileMark />
						<FilePath nameOnly />
					</FailureList>
				</div>
			)}
		</div>
	);
}
