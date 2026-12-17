import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/**
 * A USB drive and the rekordbox file are written when Export is pressed, never on their own, so
 * their screens never say "sync". This reads every text they can show and fails when one does.
 */

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The screens of DJ gear: USB drives, their export, and the rekordbox file. */
const GEAR_SOURCES = [
	"components/sidebar-gear.tsx",
	"components/usb-drives.tsx",
	"components/usb-browser.tsx",
	"components/usb-export.tsx",
	"components/usb-outputs.tsx",
	"components/usb-review.tsx",
	"components/rekordbox-source.tsx",
	"components/rekordbox-view.tsx",
	"lib/usb-outputs.ts",
	"routes/usb.tsx",
	"routes/rekordbox.tsx",
] as const;

/** Every piece of text in `source` that can reach the screen: JSX text and string literals. */
function textsOf(path: string): string[] {
	const source = ts.createSourceFile(
		path,
		readFileSync(path, "utf8"),
		ts.ScriptTarget.Latest,
		true,
		ts.ScriptKind.TSX,
	);
	const texts: string[] = [];
	const visit = (node: ts.Node) => {
		// Where code comes from is not shown, e.g. `#/components/sidebar-sync.tsx`.
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			return;
		}
		if (
			ts.isJsxText(node) ||
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			texts.push(node.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return texts;
}

const saysSync = (text: string) => /sync/i.test(text.replace(/\basync\b/gi, ""));

describe("DJ gear wording", () => {
	it.each(GEAR_SOURCES)("%s never says sync", (file) => {
		expect(textsOf(`${SOURCE_ROOT}${file}`).filter(saysSync)).toEqual([]);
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
