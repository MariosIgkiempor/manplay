const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
	["day", 86_400],
	["hour", 3600],
	["minute", 60],
];

/** "2 hours ago" style label for a unix timestamp in seconds. */
export function timeAgo(unixSeconds: number, nowMs: number = Date.now()): string {
	const diff = unixSeconds - Math.floor(nowMs / 1000);
	for (const [unit, secs] of UNITS) {
		if (Math.abs(diff) >= secs) {
			return rtf.format(Math.trunc(diff / secs), unit);
		}
	}
	return "just now";
}

/** How long ago in a few characters, for a large figure: "<1m", "4m", "3h", "9d". */
export function shortAgo(unixSeconds: number, nowMs: number = Date.now()): string {
	const secs = Math.max(0, Math.floor(nowMs / 1000) - unixSeconds);
	if (secs < 60) {
		return "<1m";
	}
	if (secs < 3600) {
		return `${Math.floor(secs / 60)}m`;
	}
	if (secs < 86_400) {
		return `${Math.floor(secs / 3600)}h`;
	}
	return `${Math.floor(secs / 86_400)}d`;
}

function startOfDay(ms: number): number {
	const day = new Date(ms);
	return new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime();
}

/** The local day a list of past things groups under: "Today", "Yesterday", or the date. */
export function dayLabel(unixSeconds: number, nowMs: number = Date.now()): string {
	const day = new Date(unixSeconds * 1000);
	const days = Math.round((startOfDay(nowMs) - startOfDay(day.getTime())) / 86_400_000);
	if (days <= 0) {
		return "Today";
	}
	if (days === 1) {
		return "Yesterday";
	}
	return day.toLocaleDateString(undefined, {
		weekday: "short",
		day: "numeric",
		month: "short",
		year: day.getFullYear() === new Date(nowMs).getFullYear() ? undefined : "numeric",
	});
}

/**
 * When something happened, for a row under its day's heading (`dayLabel`): how long ago for
 * today's, else the time of day.
 */
export function timeInDay(unixSeconds: number, nowMs: number = Date.now()): string {
	if (startOfDay(unixSeconds * 1000) === startOfDay(nowMs)) {
		return timeAgo(unixSeconds, nowMs);
	}
	return timeOfDay(unixSeconds);
}

/** "10:37", as the device writes a time. */
export function timeOfDay(unixSeconds: number): string {
	return new Date(unixSeconds * 1000).toLocaleTimeString(undefined, {
		hour: "numeric",
		minute: "2-digit",
	});
}

/** The day of a folder named for when it was made ("2026-11-15-221530"), as a date to read. */
export function stampedDay(stamp: string): string {
	return new Date(`${stamp.slice(0, 10)}T00:00`).toLocaleDateString(undefined, {
		dateStyle: "medium",
	});
}

/** m:ss for a duration in seconds. */
export function clock(seconds: number): string {
	if (!Number.isFinite(seconds) || seconds < 0) {
		return "0:00";
	}
	const m = Math.floor(seconds / 60);
	const s = Math.floor(seconds % 60);
	return `${m}:${String(s).padStart(2, "0")}`;
}

/** "1 song", "1,200 songs": a count and its word, plural unless it is one. */
export function countOf(n: number, word: string, plural = `${word}s`): string {
	return `${n.toLocaleString()} ${n === 1 ? word : plural}`;
}

/** A device as the shared library names it, and whether it is this one. */
export interface DeviceName {
	name: string;
	here: boolean;
}

/** A device's name where the text cannot hold markup, such as a menu option (`Device` otherwise). */
export function deviceLabel({ name, here }: DeviceName): string {
	return here ? `${name} (this device)` : name;
}

/** "4.2 MB" style file size. */
export function formatBytes(bytes: number): string {
	if (bytes < 1024 * 1024) {
		return `${Math.max(1, Math.round(bytes / 1024))} KB`;
	}
	if (bytes < 1024 * 1024 * 1024) {
		return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
	}
	return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

/** "1m 05s" / "42s" / "<1s" for a duration in seconds. */
export function duration(seconds: number): string {
	if (seconds < 1) {
		return "<1s";
	}
	const h = Math.floor(seconds / 3600);
	const m = Math.floor((seconds % 3600) / 60);
	const sec = Math.floor(seconds % 60);
	if (h > 0) {
		return `${h}h ${String(m).padStart(2, "0")}m`;
	}
	return m > 0 ? `${m}m ${String(sec).padStart(2, "0")}s` : `${sec}s`;
}

const compactNumber = new Intl.NumberFormat(undefined, { notation: "compact" });

/** A count in at most four characters, e.g. 1.2K, for tight spots such as the sidebar. */
export function compactCount(n: number): string {
	return compactNumber.format(n);
}
