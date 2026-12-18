import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { JobsContext } from "#/context/jobs-context.ts";
import {
	cancelAnalysis,
	onBackupProgress,
	onBackupStatus,
	onRestoreStatus,
	onSongFetchProgress,
	onSyncProgress,
	onWaveformProgress,
	type RestoreView,
	targetName,
	type WaveformProgress,
} from "#/lib/api.ts";
import {
	applyReport,
	backupJobId,
	clearFinished,
	dropJob,
	finishJob,
	finishKinds,
	type JobsState,
	jobId,
	NO_JOBS,
	syncJobId,
} from "#/lib/jobs.ts";
import { BACKUPS_KEY, RESTORE_KEY, useSyncTargets } from "#/lib/queries.ts";
import { useAnalysisProgress } from "#/lib/use-analysis-progress.ts";

/** Show new analysis results in the lists every this many files. */
const ANALYSIS_REFRESH_EVERY = 10;
/** Show downloaded waveforms in the lists every this many files. */
const WAVEFORM_REFRESH_EVERY = 40;

/** What the jobs card calls a sync: one someone started, or songs going on their own. */
const syncTitle = (name: string | undefined, automatic: boolean) =>
	automatic
		? `Songs with ${name ?? "the Remote Library"}`
		: name === undefined
			? "Sync"
			: `Sync to ${name}`;

/** Subscribes to a backend event for as long as the provider is mounted. */
function useEvent<T>(
	subscribe: (listener: (payload: T) => void) => Promise<() => void>,
	handler: (payload: T) => void,
) {
	const latest = useRef(handler);
	latest.current = handler;
	useEffect(() => {
		let cancelled = false;
		let stop: (() => void) | undefined;
		void subscribe((payload) => latest.current(payload)).then((fn) => {
			if (cancelled) {
				fn();
			} else {
				stop = fn;
			}
		});
		return () => {
			cancelled = true;
			stop?.();
		};
	}, [subscribe]);
}

/**
 * Follows every background job's progress events, for the status bar's pills and the jobs card,
 * and refreshes the lists as their results come in.
 */
export function JobsProvider({ children }: { children: ReactNode }) {
	const queryClient = useQueryClient();
	const [jobs, setJobs] = useState<JobsState>(NO_JOBS);
	const [analysisStopping, setAnalysisStopping] = useState(false);
	const targets = useSyncTargets().data;
	const targetNames = useRef(new Map<number, string>());
	targetNames.current = new Map((targets ?? []).map((t) => [t.id, targetName(t)]));

	useEvent(onSyncProgress, (p) => {
		const id = syncJobId(p.targetId);
		const name = targetNames.current.get(p.targetId);
		const now = Date.now();
		setJobs((state) => {
			const next = applyReport(
				state,
				{
					id,
					kind: "sync",
					title: syncTitle(name, p.automatic),
					done: p.done,
					total: p.total,
					failed: p.failed,
					current: p.current,
				},
				now,
			);
			return p.done >= p.total ? finishJob(next, id, now) : next;
		});
	});

	useEvent(onBackupProgress, (p) => {
		const name = targetNames.current.get(p.targetId);
		setJobs((state) =>
			applyReport(
				state,
				{
					id: backupJobId(p.targetId),
					kind: "backup",
					title: name ? `Backup to ${name}` : "Backup",
					done: p.done,
					total: p.total,
					failed: p.failed,
					current: p.current,
				},
				Date.now(),
			),
		);
	});

	useEvent(onBackupStatus, (change) => {
		void queryClient.invalidateQueries({ queryKey: BACKUPS_KEY });
		if (change.phase === "started") {
			return;
		}
		const id = backupJobId(change.targetId);
		const now = Date.now();
		setJobs((state) => (change.completed ? finishJob(state, id, now) : dropJob(state, id)));
		void queryClient.invalidateQueries({ queryKey: ["sync-history"] });
		if (change.wrote) {
			void queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			void queryClient.invalidateQueries({ queryKey: ["tracks"] });
		}
	});

	useEvent(onRestoreStatus, (next) => {
		const id = jobId("restore");
		const now = Date.now();
		const before = queryClient.getQueryData<RestoreView>(RESTORE_KEY)?.state.kind;
		queryClient.setQueryData<RestoreView>(RESTORE_KEY, (view) => view && { ...view, state: next });
		if (next.kind !== before) {
			void queryClient.invalidateQueries({ queryKey: RESTORE_KEY });
		}
		if (next.kind !== "downloading") {
			setJobs((state) =>
				next.kind === "waitingForRestart" ? finishJob(state, id, now) : dropJob(state, id),
			);
			return;
		}
		setJobs((state) =>
			applyReport(
				state,
				{
					id,
					kind: "restore",
					title: "Songs of your library, from the Backup",
					done: next.done,
					total: next.total,
					failed: next.failed,
					current: next.current,
				},
				now,
			),
		);
	});

	useEvent(onSongFetchProgress, (p) => {
		const id = jobId("songFetch");
		const now = Date.now();
		if (p.total === 0) {
			setJobs((state) => finishJob(state, id, now));
			void queryClient.invalidateQueries({ queryKey: ["tracks"] });
			return;
		}
		setJobs((state) =>
			applyReport(
				state,
				{
					id,
					kind: "songFetch",
					title: "Songs other devices added",
					done: p.done,
					total: p.total,
					failed: p.failed,
					current: p.current,
				},
				now,
			),
		);
	});

	const lastWaveformRefresh = useRef(0);
	const lastWaveformPhase = useRef<WaveformProgress["phase"]>("done");
	useEvent(onWaveformProgress, (p) => {
		const now = Date.now();
		if (p.phase !== lastWaveformPhase.current) {
			lastWaveformRefresh.current = 0;
			lastWaveformPhase.current = p.phase;
		}
		if (p.phase === "done") {
			setJobs((state) => finishKinds(state, ["waveformUpload", "waveformDownload"], now));
			void queryClient.invalidateQueries({ queryKey: ["tracks"] });
			return;
		}
		const kind = p.phase === "upload" ? "waveformUpload" : "waveformDownload";
		const id = jobId(kind);
		setJobs((state) =>
			applyReport(
				finishKinds(state, ["waveformUpload", "waveformDownload"], now, id),
				{
					id,
					kind,
					title:
						p.phase === "upload"
							? "Waveforms to the shared library"
							: "Waveforms from the shared library",
					done: p.done,
					total: p.total,
					failed: 0,
					current: null,
				},
				now,
			),
		);
		if (p.phase === "download" && p.done - lastWaveformRefresh.current >= WAVEFORM_REFRESH_EVERY) {
			lastWaveformRefresh.current = p.done;
			void queryClient.invalidateQueries({ queryKey: ["tracks"] });
		}
	});

	const analysis = useAnalysisProgress();
	useEffect(() => {
		const now = Date.now();
		const p = analysis.progress;
		if (!analysis.running) {
			setAnalysisStopping(false);
			setJobs((state) => finishKinds(state, ["analysis", "analysisSave"], now));
			return;
		}
		if (p === null) {
			return;
		}
		const kind = p.phase === "saving" ? "analysisSave" : "analysis";
		const id = jobId(kind);
		setJobs((state) =>
			applyReport(
				finishKinds(state, ["analysis", "analysisSave"], now, id),
				{
					id,
					kind,
					title: p.phase === "saving" ? "BPM & key into the files' tags" : "BPM & key analysis",
					done: p.done,
					total: p.total,
					failed: p.failed,
					current: p.current,
				},
				now,
			),
		);
	}, [analysis.running, analysis.progress]);

	const analysed = analysis.progress?.phase === "analyzing" ? analysis.progress.done : 0;
	useEffect(() => {
		if (analysed > 0 && analysed % ANALYSIS_REFRESH_EVERY === 0) {
			void queryClient.invalidateQueries({ queryKey: ["tracks"] });
		}
	}, [analysed, queryClient]);

	const value = useMemo(
		() => ({
			jobs,
			analysisStopping,
			clearFinished: () => setJobs(clearFinished),
			stopAnalysis: () => {
				setAnalysisStopping(true);
				void cancelAnalysis();
			},
		}),
		[jobs, analysisStopping],
	);
	return <JobsContext.Provider value={value}>{children}</JobsContext.Provider>;
}
