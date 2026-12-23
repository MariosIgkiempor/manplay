import { describe, expect, it } from "vitest";
import { appSources, textsOf } from "#/lib/shown-texts.ts";

/**
 * Where songs go has three names: the Remote Library, a Backup and DJ gear. "Destination" and
 * "Files only" were names for several of them at once, and "Export" now means writing to DJ gear
 * only. This reads every text the app can show and fails when one of them comes back.
 */

/** The screens and names of DJ gear, where Export is the word. */
const GEAR_SOURCES: ReadonlySet<string> = new Set([
	"components/export-list.tsx",
	"components/export-name-field.tsx",
	"components/rekordbox-source.tsx",
	"components/rekordbox-view.tsx",
	"components/sidebar-gear.tsx",
	// The sidebar's section that holds DJ gear, beside Import.
	"components/sidebar.tsx",
	"components/usb-drives.tsx",
	"components/usb-export.tsx",
	"components/usb-export-run.tsx",
	"lib/export-name.ts",
	"lib/export-question.ts",
	"lib/usb-outputs.ts",
	// A smart playlist's songs are picked when it is written to a drive.
	"lib/use-smart-playlist-menu.tsx",
	"components/smart-playlist-view.tsx",
	// Names as they are written to drives and rekordbox.
	"components/name-settings.tsx",
	"components/word-tags.tsx",
	"lib/use-export-emoji.ts",
	// The player's own history, card and tutorial name the drive or rekordbox beside the word.
	"lib/detail-views.ts",
	"lib/library-changes.ts",
	"lib/library-history.ts",
	"lib/tutorial-phone-script.ts",
	"lib/tutorial-script.ts",
	// The status bar and the jobs card follow an export to a drive, which they name.
	"context/jobs-provider.tsx",
	"lib/jobs.ts",
]);

/** A value code compares or stores, e.g. `export_to_usb` or `jellyfin-destinations`, not a sentence. */
const isCodeValue = (text: string) =>
	/^[a-z][\w.]*$/.test(text) || /^[a-z]+([-_/][\w$]+)+$/.test(text) || text.startsWith("/");

/** Class names name a group of elements after the code, e.g. `group/export`. */
const isClassList = (text: string) => /(^|\s)(group|group-hover)\/\w+/.test(text);

/** One word that is also a label, which `isCodeValue` would take for code. */
const isLabel = (text: string) => /^[A-Z]/.test(text.trim());

const sentencesOf = (file: string) =>
	textsOf(file).filter((text) => isLabel(text) || !(isCodeValue(text) || isClassList(text)));

const saysOldName = (text: string) => /\bdestinations?\b|\bfiles[- ]only\b/i.test(text);
/** Names the app no longer uses: Remote Library, Metadata, music folder and Needs you replaced them. */
const RETIRED_NAMES = /shared library|tag database|library folder|wait(s|ing)? for you\b/i;
const saysRetiredName = (text: string) => RETIRED_NAMES.test(text);
const saysExport = (text: string) => /\bexport/i.test(text);

/** Every file's texts, read once: all tests look through the same ones. */
const TEXTS: ReadonlyMap<string, string[]> = new Map(
	appSources().map((file) => [file, sentencesOf(file)]),
);

const textsSaying = (says: (text: string) => boolean, files: readonly string[]) =>
	files.flatMap((file) =>
		(TEXTS.get(file) ?? []).filter(says).map((text) => `${file}: ${text.trim()}`),
	);

describe("the names of the places songs go to", () => {
	it("no text says destination or Files only", () => {
		expect(textsSaying(saysOldName, [...TEXTS.keys()])).toEqual([]);
	});

	it("no text says a retired name", () => {
		expect(textsSaying(saysRetiredName, [...TEXTS.keys()])).toEqual([]);
	});

	it("only DJ gear says Export", () => {
		const others = [...TEXTS.keys()].filter((file) => !GEAR_SOURCES.has(file));
		expect(textsSaying(saysExport, others)).toEqual([]);
	});

	it("every source listed as DJ gear says it, so the list stays short", () => {
		const quiet = [...GEAR_SOURCES].filter((file) => textsSaying(saysExport, [file]).length === 0);
		expect(quiet).toEqual([]);
	});

	it.each([
		{ text: "Add destination…", old: true },
		{ text: "Destinations", old: true },
		{ text: "Files only", old: true },
		{ text: "files-only", old: true },
		{ text: "Remote Library and Backups", old: false },
	])("reads $text as an old name: $old", ({ text, old }) => {
		expect(saysOldName(text)).toBe(old);
	});

	it.each([
		{ text: "jellyfin-destinations", code: true },
		{ text: "export_to_usb", code: true },
		{ text: "/export/$", code: true },
		{ text: "destination", code: true },
		{ text: "Nothing changes on the destination.", code: false },
		{ text: "your destinations", code: false },
	])("reads $text as code: $code", ({ text, code }) => {
		expect(isCodeValue(text)).toBe(code);
	});
});
