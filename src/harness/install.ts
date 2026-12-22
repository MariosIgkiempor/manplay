import { isTauri, invoke as tauriInvoke } from "@tauri-apps/api/core";
import type { EventCallback } from "@tauri-apps/api/event";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { z } from "zod";
import {
	type BackupStatus,
	browseSchema,
	controlSchema,
	type LibrarySyncStatus,
	type RestoreState,
	type UsbDrive,
	type UsbExportProgress,
} from "#/lib/api.ts";
import { type Backend, replaceBackend } from "#/lib/backend.ts";
import { CHAPTER_IDS, type ChapterId } from "#/lib/tutorial.ts";
import { enterTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { crossingNow } from "#/lib/tutorial-transition.ts";
import { exportSteps } from "#/lib/usb-outputs.ts";
import { madeUpDevice, standsBeside, windowBeside } from "./demo-frames.ts";
import {
	type AnalysisRun,
	createFakeBackend,
	DRIVE_ON_THE_PHONE,
	type FakeBackend,
	type FakeDevice,
	PHONE_STARTS_CHAPTER,
	SCENARIOS,
	type Scenario,
	type TimedUsbExport,
} from "./fake-backend.ts";
import type { BackupWork } from "./fake-backups.ts";
import { hashText, LIBRARY_ROOT } from "./fake-library.ts";
import { NOTHING_PLUGGED_IN, pluggedIn, type SimHardware } from "./fake-perform.ts";
import {
	ANSWERED_BY_THE_PHONE,
	createNewsDesk,
	linkLibrary,
	type SharedLibrary,
	type SongLookup,
	seenFromThePhone,
	tellApp,
} from "./shared-library.ts";
import { type ControllerAnswer, createWebController } from "./web-controller.ts";

/**
 * Puts the fake backend where Tauri's would be: for `vite --mode harness`, the app in a plain
 * browser (`docs/harness.md`), and for the tutorial's sandbox inside the desktop app
 * (`src/client.tsx`).
 */

const SCENARIO_KEY = "manplay-harness-scenario";

/** What a driver reads and calls from outside the page, as `window.__harness`. */
export interface HarnessHandle {
	scenario: Scenario;
	/** Commands the app called that the fake backend has no answer for. */
	unhandled: string[];
	/** Every command called, oldest first. */
	calls: string[];
	/** Sends a backend event (e.g. `sync-progress`) to the app. */
	emit: (event: string, payload: unknown) => Promise<void>;
	/** Starts the app again from another scenario. */
	setScenario: (scenario: Scenario) => void;
	/**
	 * Makes `command` slow (answered after `delayMs`) or fail (rejected with `error`), until
	 * cleared with `fault(command, null)`, reloads included: to watch what the app shows while an
	 * action or a page's reads run, or when they fail. `"*"` stands for every command without a
	 * fault of its own.
	 */
	fault: (command: string, fault: CommandFault | null) => void;
	/** Shows the Backup on a destination in another state, until its next run or a reload. */
	backup: (targetId: number, status: BackupStatus) => void;
	/** Shows the whole restore that goes on in another state; start one first. */
	restore: (state: RestoreState) => void;
	/**
	 * The made-up DDJ-400 used by hand: a `Control` (`{ kind: "play", deck: "one" }`) as its
	 * buttons, knobs and faders send it, or a turn, press or LOAD of its browse section.
	 */
	ddj: (action: unknown) => Promise<void>;
	/** Plugs in or pulls out the controller and the sound card the made-up engine has. */
	perform: (hardware: Partial<SimHardware>) => void;
	/**
	 * Looks for a real DDJ-400 or DDJ-FLX4 on this computer, through the browser's MIDI, to play
	 * the made-up engine with; the browser asks the visitor first. The website's demo calls it.
	 */
	controller: () => Promise<ControllerAnswer>;
	/** The library this frame of the website's demo lends the phone's now; null on any other. */
	library: () => SharedLibrary | null;
	/** The tutorial's chapter going on; null outside the tutorial. */
	chapter: () => ChapterId | null;
}

/** How a command misbehaves, for `HarnessHandle.fault`. */
export interface CommandFault {
	delayMs?: number;
	/** Set, the command fails with this message after its delay. */
	error?: string;
}

export interface HarnessWindow {
	__harness?: HarnessHandle;
}

/** Where faults are kept, so they last through a reload and a page's first reads can be slow or fail. */
const FAULTS_KEY = "manplay-harness-faults";

function readFaults(): Map<string, CommandFault> {
	try {
		return new Map(JSON.parse(window.sessionStorage.getItem(FAULTS_KEY) ?? "[]"));
	} catch {
		return new Map();
	}
}

/** Waits and fails as a command's fault says; does nothing without one. */
async function misbehave(fault: CommandFault | undefined): Promise<void> {
	if (fault?.delayMs) {
		await new Promise((resolve) => setTimeout(resolve, fault.delayMs));
	}
	if (fault?.error !== undefined) {
		throw new Error(fault.error);
	}
}

function readScenario(): Scenario {
	const stored = window.sessionStorage.getItem(SCENARIO_KEY);
	return SCENARIOS.find((scenario) => scenario === stored) ?? "full";
}

/** A cover drawn from a name: the same album always gets the same colours. */
function coverUrl(name: string): string {
	const hash = hashText(name);
	const hue = hash % 360;
	const second = (hue + 40 + ((hash >>> 9) % 80)) % 360;
	const radius = 18 + ((hash >>> 17) % 22);
	const svg =
		`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100">` +
		`<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">` +
		`<stop offset="0" stop-color="hsl(${hue} 55% 42%)"/>` +
		`<stop offset="1" stop-color="hsl(${second} 60% 22%)"/></linearGradient></defs>` +
		`<rect width="100" height="100" fill="url(#g)"/>` +
		`<circle cx="${30 + ((hash >>> 5) % 40)}" cy="${30 + ((hash >>> 13) % 40)}" r="${radius}" ` +
		`fill="hsl(${second} 70% 70% / 0.35)"/></svg>`;
	// The app appends `?v=…`; after the `#` that is a fragment, not part of the picture.
	return `data:image/svg+xml,${encodeURIComponent(svg)}#`;
}

/** The album folder a cover belongs to: of a song by id, or of a file or folder by path. */
function albumOf(songs: SongLookup, source: string): string | null {
	const track = /^\d+$/.test(source) ? songs.trackById(Number(source)) : songs.trackByPath(source);
	if (track) {
		return `${track.artist}/${track.album}`;
	}
	return source.startsWith(LIBRARY_ROOT) ? source.slice(LIBRARY_ROOT.length + 1) : null;
}

const silence = new Map<number, string>();

/** A silent WAV of the given length, so the player runs its clock without real audio. */
function silentAudioUrl(seconds: number): string {
	const known = silence.get(seconds);
	if (known !== undefined) {
		return known;
	}
	const sampleRate = 8000;
	const samples = seconds * sampleRate;
	const bytes = new Uint8Array(44 + samples).fill(128, 44);
	const view = new DataView(bytes.buffer);
	const ascii = (offset: number, value: string) => {
		for (let index = 0; index < value.length; index += 1) {
			view.setUint8(offset + index, value.charCodeAt(index));
		}
	};
	ascii(0, "RIFF");
	view.setUint32(4, 36 + samples, true);
	ascii(8, "WAVEfmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate, true);
	view.setUint16(32, 1, true);
	view.setUint16(34, 8, true);
	ascii(36, "data");
	view.setUint32(40, samples, true);
	const url = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
	silence.set(seconds, url);
	return url;
}

function fileUrl(songs: SongLookup, path: string, protocol: string): string {
	if (protocol === "lookup-cover") {
		// A looked-up release's cover, drawn from its id.
		return coverUrl(path);
	}
	if (protocol === "art") {
		const own = songs.coverOf(path);
		if (own !== undefined) {
			return own === null ? "harness-no-art:" : coverUrl(own);
		}
		const album = albumOf(songs, path);
		// One album in nine has no cover, so the placeholder is on screen too.
		return album === null || hashText(album) % 9 === 0 ? "harness-no-art:" : coverUrl(album);
	}
	const track = songs.trackByPath(path);
	return silentAudioUrl(Math.round((track?.durationMs ?? 200_000) / 1000));
}

/** Events the fake backend's driver sends, delivered to the app's listeners by name. */
function createEventBus(sent: (event: string, payload: unknown) => void = () => undefined) {
	const listeners = new Map<string, Set<EventCallback<unknown>>>();
	const hear = (event: string, payload: unknown) => {
		for (const handler of listeners.get(event) ?? []) {
			handler({ event, id: 0, payload });
		}
	};
	return {
		hears: (event: string) => (listeners.get(event)?.size ?? 0) > 0,
		listen(event: string, handler: EventCallback<unknown>) {
			const named = listeners.get(event) ?? new Set();
			named.add(handler);
			listeners.set(event, named);
			return Promise.resolve(() => {
				named.delete(handler);
			});
		},
		emit(event: string, payload: unknown) {
			hear(event, payload);
			sent(event, payload);
			return Promise.resolve();
		},
		/** Sends an event about what this device alone is doing. */
		emitHere(event: string, payload: unknown) {
			hear(event, payload);
			return Promise.resolve();
		},
	};
}

/** How long the made-up analysis takes in all: long enough to watch the pill fill. */
const ANALYSIS_TOTAL_MS = 4000;

/**
 * Works through the tutorial's analysis song by song, sending the progress events the real
 * backend sends (`analysis-progress`, then `analysis-finished`), and stopping on `cancel`.
 */
function createAnalysisDriver(backend: FakeBackend, events: ReturnType<typeof createEventBus>) {
	let cancelled = false;
	const work = async (run: AnalysisRun) => {
		const total = run.paths.length;
		const report = (songsDone: number) =>
			events.emit("analysis-progress", {
				phase: "analyzing",
				done: songsDone,
				total,
				failed: 0,
				current: run.paths[songsDone - 1] ?? null,
			});
		cancelled = false;
		await report(0);
		let finished = 0;
		while (finished < total && !cancelled) {
			await new Promise((resolve) => setTimeout(resolve, ANALYSIS_TOTAL_MS / total));
			run.finishSong(finished);
			finished += 1;
			await report(finished);
		}
		await events.emit("analysis-finished", null);
		return { analyzed: finished, failed: 0, cancelled: total - finished, tags: null };
	};
	return {
		/**
		 * Answers `analyze_tracks` over time and notes `cancel_analysis`; `null` for any other
		 * command, and for an analysis the backend answers at once.
		 */
		answer: (command: string, args: Record<string, unknown>) => {
			if (command === "cancel_analysis") {
				cancelled = true;
			}
			const run = command === "analyze_tracks" ? backend.analysisRun(args) : null;
			return run === null ? null : work(run);
		},
	};
}

/** How long a made-up sync of the shared library takes: long enough to see that it runs. */
const LIBRARY_SYNC_MS = 900;

/** How long a made-up Backup's run takes in all: long enough to watch its pill fill. */
const BACKUP_TOTAL_MS = 4000;

/**
 * Runs a Backup the way the real worker does: the command answers at once, then the songs go a
 * file at a time with the `backup-status` and `backup-progress` events of a run.
 */
function createBackupDriver(backend: FakeBackend, events: ReturnType<typeof createEventBus>) {
	const work = async (run: BackupWork) => {
		const { targetId, files } = run;
		const total = files.length;
		run.start();
		await events.emit("backup-status", { targetId, phase: "started" });
		for (let done = 0; done < total; done += 1) {
			await events.emit("backup-progress", {
				targetId,
				done,
				total,
				failed: 0,
				current: files[done] ?? "",
			});
			await new Promise((resolve) => setTimeout(resolve, BACKUP_TOTAL_MS / total));
			run.finishFile(done);
		}
		run.finish();
		await events.emit("backup-status", {
			targetId,
			phase: "ended",
			wrote: total > 0,
			completed: true,
		});
	};
	const starts = new Set([
		"backup_now",
		"backup_allow_removals",
		"backup_allow_replacing",
		"choose_backup",
	]);
	return {
		/** Starts a Backup's run once a command that asks for one has been answered. */
		after: (command: string, { targetId }: { targetId?: unknown }) => {
			const run = starts.has(command) ? backend.backupWork(Number(targetId)) : null;
			if (run !== null) {
				setTimeout(() => void work(run), 0);
			}
		},
	};
}

/** How long a made-up restore takes in all. */
const RESTORE_TOTAL_MS = 6000;

/** Takes a whole restore to its restart, a song at a time, with the events of the real one. */
function createRestoreDriver(backend: FakeBackend, show: (state: RestoreState) => Promise<void>) {
	/** Counts the runs, so one that was stopped or started again sends nothing more. */
	let latest = 0;
	const work = async (states: readonly RestoreState[]) => {
		latest += 1;
		const run = latest;
		for (const state of states) {
			if (run !== latest) {
				return;
			}
			await show(state);
			await new Promise((resolve) => setTimeout(resolve, RESTORE_TOTAL_MS / states.length));
		}
	};
	return {
		after: (command: string) => {
			if (command === "stop_restore") {
				latest += 1;
				void show({ kind: "none" });
			}
			const states =
				command === "start_restore" || command === "retry_restore" ? backend.restoreStates() : null;
			if (states !== null) {
				setTimeout(() => void work(states), 0);
			}
		},
		/** Holds the restore in `state`. */
		hold: (state: RestoreState) => {
			latest += 1;
			void show(state);
		},
	};
}

/** How long the made-up export to the stick takes in all: long enough to read its steps. */
const USB_EXPORT_TOTAL_MS = 4000;

/**
 * Works through an export step by step, sending the `usb-export-progress` events the real
 * backend sends, and answers `export_to_usb` when the stick holds the playlists.
 */
function createUsbExportDriver(emit: ReturnType<typeof createEventBus>["emit"]) {
	const work = async (run: TimedUsbExport) => {
		const steps = exportSteps(run.outputs);
		const stepMs = USB_EXPORT_TOTAL_MS / steps.length;
		const report = (
			phase: UsbExportProgress["phase"],
			done: number,
			total: number,
			current: string,
		) => emit("usb-export-progress", { phase, done, total, current });
		for (const [phase, label] of steps) {
			if (phase === "copying") {
				const total = run.songs.length;
				for (let done = 0; done < total; done += 1) {
					await report(phase, done, total, run.songs[done] ?? label);
					await new Promise((resolve) => setTimeout(resolve, stepMs / total));
				}
			} else {
				await report(phase, 0, 1, label);
				await new Promise((resolve) => setTimeout(resolve, stepMs));
			}
		}
		return run.finish();
	};
	return {
		/** Answers `export_to_usb` over time; `null` for any other command. */
		answer: (backend: FakeBackend, command: string, args: Record<string, unknown>) =>
			command === "export_to_usb" ? work(backend.usbExportRun(args)) : null,
	};
}

/** How often the made-up engine reports, as the real one does: about thirty times a second. */
const PERFORM_REPORT_MS = 33;
/** How long a song takes to go on a deck: the real engine decodes it first. */
const PERFORM_LOAD_MS = 700;

/**
 * Runs the made-up performance engine in time: while the page has it started, it moves on and
 * sends `perform-state`; a song takes a moment to load; and the made-up DDJ-400 can be used by
 * hand (`HarnessHandle.ddj`).
 */
function createPerformDriver(backend: FakeBackend, events: ReturnType<typeof createEventBus>) {
	const { perform } = backend;
	let last = performance.now();
	const report = () => {
		const state = perform.state();
		controller.show(state);
		return events.emit("perform-state", state);
	};
	const ddj = async (action: unknown) => {
		const browse = browseSchema.safeParse(action);
		if (browse.success) {
			await events.emit("perform-browse", browse.data);
			return;
		}
		perform.apply(controlSchema.parse(action));
		await report();
	};
	const plug = (hardware: Partial<SimHardware>) => {
		perform.setHardware(hardware);
		void report();
	};
	const controller = createWebController({
		action: (action) => void ddj("control" in action ? action.control : action.browse),
		plugged: (name) => plug(name === null ? NOTHING_PLUGGED_IN : pluggedIn(name)),
	});
	void controller.askIfAllowed();
	setInterval(() => {
		const now = performance.now();
		if (perform.running()) {
			perform.advance((now - last) / 1000);
			void report();
		}
		last = now;
	}, PERFORM_REPORT_MS);
	return {
		/** Answers `perform_load` once the song would be decoded; `null` for any other command. */
		answer: (command: string, args: Record<string, unknown>) =>
			command === "perform_load"
				? new Promise((resolve) => setTimeout(resolve, PERFORM_LOAD_MS)).then(
						() => backend.run(command, args).result,
					)
				: null,
		ddj,
		plug,
		controller: controller.ask,
	};
}

/** A command's arguments by name; none for one called with bytes. */
const payloadOf = (args: unknown): Record<string, unknown> =>
	typeof args === "object" && args && !ArrayBuffer.isView(args)
		? (args as Record<string, unknown>)
		: {};

/** The phone's way to the library of the computer in the frame beside it. */
const linkToComputer = (events: ReturnType<typeof createEventBus>) =>
	linkLibrary(
		() => (windowBeside("computer") as HarnessWindow | null)?.__harness?.library() ?? null,
		{
			event: (name, payload) => {
				if (events.hears(name)) {
					void events.emit(name, structuredClone(payload));
				}
			},
			changed: () => tellApp("changed"),
			restarted: () => tellApp("restarted"),
		},
	);

/** What `tutorial_start_chapter` is called with, as one chapter leads on to the next. */
const startedChapterSchema = z.object({ chapter: z.enum(CHAPTER_IDS) });

/** What the phone itself does for how the app looks and feels, whatever library is in it. */
const ASKED_OF_THE_PHONE = new Set(["phone_page_shown", "phone_haptic", "phone_set_theme"]);

/**
 * Runs the app on the fake backend: from the scenario the harness chose, or the tutorial's
 * library built up to the chapter it starts at.
 */
export function installFakeBackend(tutorialStart?: ChapterId): void {
	const scenario = tutorialStart === undefined ? readScenario() : "tutorial";
	const backend = createFakeBackend(scenario, tutorialStart, madeUpDevice());
	const newsDesk = createNewsDesk(backend);
	const events = createEventBus(newsDesk.sent);
	let chapter: ChapterId | null = tutorialStart ?? null;
	const setScenario = (next: Scenario) => {
		window.sessionStorage.setItem(SCENARIO_KEY, next);
		window.location.reload();
	};
	const restoreDriver = createRestoreDriver(backend, (state) => {
		backend.setRestoreState(state);
		return events.emit("restore-status", state);
	});
	const handle: HarnessHandle = {
		scenario,
		unhandled: [],
		calls: [],
		emit: events.emit,
		setScenario,
		restore: restoreDriver.hold,
		fault: () => undefined,
		ddj: () => Promise.resolve(),
		perform: () => undefined,
		controller: () => Promise.resolve("unsupported"),
		library: () => null,
		chapter: () => chapter,
		backup: (targetId, status) => {
			backend.setBackupStatus(targetId, status);
			void events.emit("backup-status", {
				targetId,
				phase: "ended",
				wrote: false,
				completed: false,
			});
		},
	};
	const faults = readFaults();
	handle.fault = (command, fault) => {
		if (fault === null) {
			faults.delete(command);
		} else {
			faults.set(command, fault);
		}
		window.sessionStorage.setItem(FAULTS_KEY, JSON.stringify([...faults]));
	};
	const analysisDriver = createAnalysisDriver(backend, events);
	const backupDriver = createBackupDriver(backend, events);
	/** The progress of an export goes to the device that asked for it: only that one hears its end. */
	const usbExportDrivers: Record<FakeDevice, ReturnType<typeof createUsbExportDriver>> = {
		computer: createUsbExportDriver(events.emitHere),
		iphone: createUsbExportDriver((event, payload) => {
			newsDesk.sent(event, payload);
			return Promise.resolve();
		}),
	};
	const performDriver = createPerformDriver(backend, events);
	handle.ddj = performDriver.ddj;
	handle.perform = performDriver.plug;
	handle.controller = performDriver.controller;
	/** What the real backend goes on to do once it has answered. */
	const afterAnswer = (command: string, payload: object) => {
		backupDriver.after(command, payload);
		restoreDriver.after(command);
		if (command === "libsync_sync_now") {
			const { last } = backend.run("libsync_status", {}).result as LibrarySyncStatus;
			setTimeout(() => void events.emit("libsync-synced", last), LIBRARY_SYNC_MS);
		}
		if (command === "sync_rescan") {
			void events.emit("sync-scan", null);
		}
		if (command === "tutorial_start_chapter") {
			chapter = startedChapterSchema.parse(payload).chapter;
		}
		// Started again, the app has the restored library.
		if (command === "plugin:process|restart" && backend.restoreStates() !== null) {
			setScenario("restored");
		}
	};
	const answer = async (command: string, args: unknown, askedBy: FakeDevice = "computer") => {
		handle.calls.push(command);
		await misbehave(faults.get(command) ?? faults.get("*"));
		const payload = payloadOf(args);
		const timed =
			analysisDriver.answer(command, payload) ??
			usbExportDrivers[askedBy].answer(backend, command, payload) ??
			performDriver.answer(command, payload);
		if (timed !== null) {
			return timed;
		}
		const answered = backend.run(command, payload);
		if (!answered.handled) {
			handle.unhandled.push(command);
			throw new Error(`harness: the fake backend has no answer for "${command}"`);
		}
		afterAnswer(command, payload);
		return answered.result;
	};
	const link = standsBeside("computer") ? linkToComputer(events) : null;
	if (link !== null && tutorialStart !== undefined) {
		void link.answer(PHONE_STARTS_CHAPTER, { chapter: tutorialStart });
	}
	const ask = async (command: string, args: unknown) => {
		if (link !== null && command === "tutorial_start_chapter") {
			// The computer beside it starts its library again for the chapter, so the phone starts too.
			enterTutorialSandbox(startedChapterSchema.parse(args).chapter);
			return new Promise(() => undefined);
		}
		if (link === null || ANSWERED_BY_THE_PHONE.has(command)) {
			const answered = await answer(command, args);
			newsDesk.changedBy("computer");
			const drivePicked = command === "usb_drives" && (answered as UsbDrive[]).length > 0;
			return link !== null && drivePicked ? [await link.answer(DRIVE_ON_THE_PHONE, {})] : answered;
		}
		handle.calls.push(command);
		return seenFromThePhone(command, await link.answer(command, payloadOf(args)), backend);
	};
	if (standsBeside("iphone")) {
		const lent: SharedLibrary = {
			answer: async (command, args) => {
				const answered = await answer(command, structuredClone(args), "iphone");
				newsDesk.changedBy("iphone");
				return answered;
			},
			tell: newsDesk.tell,
			songs: backend,
		};
		// Going into or out of the tutorial, this frame is about to bring another library: the phone,
		// which goes with it, waits for that one.
		handle.library = () => (crossingNow().phase === "covering" ? null : lent);
	}
	const fakeBackend: Backend = {
		// On the iOS Simulator (`bun run ios:sim --made-up`) the phone under the page is a real one.
		invoke: (command, args) =>
			isTauri() && ASKED_OF_THE_PHONE.has(command)
				? tauriInvoke(command, args)
				: ask(command, args),
		listen: events.listen,
		convertFileSrc: (path, protocol = "asset") => fileUrl(link?.songs() ?? backend, path, protocol),
	};
	replaceBackend(fakeBackend);
	if (!isTauri()) {
		// In a plain browser, Tauri's own modules (the window, the updater) need an IPC to call.
		mockWindows("main");
		mockIPC(ask, { shouldMockEvents: true });
	}
	(window as HarnessWindow).__harness = handle;
}
