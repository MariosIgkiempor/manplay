#!/usr/bin/env node
/**
 * Lists the styles in `src/` that bypass the design tokens and counts each value's uses: arbitrary
 * Tailwind values (`text-[11px]`, `rounded-[14px]`, `shadow-[…]`), arbitrary properties
 * (`[font-stretch:125%]`), raw colours (`oklch(`, hex, `rgb(`) and Tailwind's own palette
 * (`text-neutral-400`, `bg-white/10`) in place of the theme's colours.
 *
 *   node scripts/style-drift.mjs            # a count per kind
 *   node scripts/style-drift.mjs --detail   # every value with its count and files
 *   node scripts/style-drift.mjs --detail type   # one kind only
 *
 * The files that define the tokens (`TOKEN_FILES`) hold raw values on purpose; their uses are
 * counted apart from the rest.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dirname, "..");
const src = join(root, "src");

/** Files that hold styles; tests, the generated route tree and the fake backend's data do not. */
function files(dir) {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) return files(path);
		if (!/\.(tsx?|css)$/.test(name)) return [];
		if (/\.test\.|routeTree\.gen|fake-backend|\.d\.ts$/.test(name)) return [];
		return [path];
	});
}

/** Where the tokens and the shared classes are defined. */
const TOKEN_FILES = new Set(["src/styles.css", "src/lib/page-layout.ts", "src/lib/type-scale.ts"]);

const PALETTE =
	"red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone|black|white";

/** Each kind of drift: what it is and how to find it in a line. The first group is the value. */
const KINDS = [
	{
		kind: "type",
		what: "font sizes, weights, leading and tracking off the scale",
		re: /(?<![\w-])((?:text|leading|tracking|font)-\[(?!(?:color|var)\b)[^\]\s"'`]+\])/g,
	},
	{
		kind: "spacing",
		what: "padding, margins and gaps off the scale",
		re: /(?<![\w-])((?:-?(?:p|px|py|pt|pb|pl|pr|ps|pe|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y))-\[[^\]\s"'`]+\])/g,
	},
	{
		kind: "radius",
		what: "corner radii off the scale",
		re: /(?<![\w-])(rounded(?:-[a-z]{1,2})?-\[[^\]\s"'`]+\])/g,
	},
	{
		kind: "shadow",
		what: "shadows written out",
		re: /(?<![\w-])((?:shadow|drop-shadow)-\[[^\]\s"'`]+\])/g,
	},
	{
		kind: "border",
		what: "border and ring widths off the scale",
		re: /(?<![\w-])((?:border|ring|outline|divide)(?:-[a-z])?-\[(?!color|var)[^\]\s"'`]+\])/g,
	},
	{
		kind: "opacity",
		what: "opacities off the scale",
		re: /(?<![\w-])((?:[a-z]+-)+[a-z]+\/\[[^\]\s"'`]+\])/g,
	},
	{
		kind: "property",
		what: "arbitrary properties",
		re: /(?<![\w-])(\[[a-z-]+:[^\]\s"'`]+\])/g,
	},
	{
		kind: "colour",
		what: "raw colours in place of a token",
		re: /(oklch\([^)]*\)|#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\))/g,
	},
	{
		kind: "palette",
		what: "Tailwind's own colours in place of the theme's",
		re: new RegExp(
			`(?<![\\w-])((?:text|bg|border|ring|fill|stroke|from|to|via|outline|divide|shadow|decoration)-(?:${PALETTE})(?:-\\d+)?(?:/\\d+)?)(?![\\w-])`,
			"g",
		),
	},
];

const found = new Map(KINDS.map(({ kind }) => [kind, new Map()]));
for (const path of files(src)) {
	const file = relative(root, path);
	const isCss = path.endsWith(".css");
	const lines = readFileSync(path, "utf8").split("\n");
	for (const [index, line] of lines.entries()) {
		const trimmed = line.trim();
		if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) continue;
		for (const { kind, re } of KINDS) {
			// The stylesheet is where tokens are defined: only colours outside a definition count.
			if (isCss && (kind !== "colour" || trimmed.startsWith("--"))) continue;
			for (const match of line.matchAll(re)) {
				const value = match[1].replace(/^(?:[\w-]+:)+/, "");
				const byValue = found.get(kind);
				const entry = byValue.get(value) ?? { count: 0, tokens: 0, at: [] };
				if (TOKEN_FILES.has(file)) entry.tokens += 1;
				else entry.count += 1;
				entry.at.push(`${file}:${index + 1}`);
				byValue.set(value, entry);
			}
		}
	}
}

const detail = process.argv.includes("--detail");
const only = process.argv.slice(2).find((arg) => !arg.startsWith("--"));
const say = (line) => process.stdout.write(`${line}\n`);
const sum = (entries, key) => entries.reduce((acc, entry) => acc + entry[key], 0);
let total = 0;
let inTokens = 0;
say("kind      uses values  tokens");
for (const { kind, what } of KINDS) {
	if (only && kind !== only) continue;
	const byValue = found.get(kind);
	const entries = [...byValue.values()];
	const uses = sum(entries, "count");
	const tokens = sum(entries, "tokens");
	const values = entries.filter((entry) => entry.count > 0).length;
	total += uses;
	inTokens += tokens;
	say(
		`${kind.padEnd(9)} ${String(uses).padStart(4)} ${String(values).padStart(6)} ${String(tokens).padStart(7)}  ${what}`,
	);
	if (!detail) continue;
	const sorted = [...byValue.entries()].sort((a, b) => b[1].count - a[1].count);
	for (const [value, { count, tokens: defined, at }] of sorted) {
		const where = [...new Set(at.map((place) => place.replace(/:\d+$/, "")))];
		const more = where.length > 4 ? ` +${where.length - 4}` : "";
		const label = count > 0 ? String(count) : `(${defined})`;
		say(`  ${label.padStart(4)}  ${value}  ${where.slice(0, 4).join(" ")}${more}`);
	}
}
say(
	`${"total".padEnd(9)} ${String(total).padStart(4)} ${"".padStart(6)} ${String(inTokens).padStart(7)}`,
);
