import { describe, expect, it } from "vitest";
import { textsOf } from "#/lib/shown-texts.ts";

/**
 * A USB drive and the rekordbox file are written when Export is pressed, never on their own, so
 * their screens never say "sync". This reads every text they can show and fails when one does.
 */

/** The screens of DJ gear: USB drives, their export, and the rekordbox file. */
const GEAR_SOURCES = [
	"components/sidebar-gear.tsx",
	"components/usb-drives.tsx",
	"components/usb-browser.tsx",
	"components/usb-export.tsx",
	"components/usb-export-run.tsx",
	"components/usb-format-chips.tsx",
	"components/export-list.tsx",
	"components/export-songs.tsx",
	"components/export-checklist.tsx",
	"components/rekordbox-source.tsx",
	"components/rekordbox-view.tsx",
	"lib/usb-outputs.ts",
	"lib/export-question.ts",
	"routes/usb.tsx",
	"routes/rekordbox.tsx",
] as const;

const saysSync = (text: string) => /sync/i.test(text.replace(/\basync\b/gi, ""));

describe("DJ gear wording", () => {
	it.each(GEAR_SOURCES)("%s never says sync", (file) => {
		expect(textsOf(file).filter(saysSync)).toEqual([]);
	});

	it.each([
		{ text: "Sync all", says: true },
		{ text: "Synced 2 days ago", says: true },
		{ text: "Not synced yet", says: true },
		{ text: "Export to drive…", says: false },
		{ text: "async", says: false },
	])("reads $text as saying sync: $says", ({ text, says }) => {
		expect(saysSync(text)).toBe(says);
	});
});
