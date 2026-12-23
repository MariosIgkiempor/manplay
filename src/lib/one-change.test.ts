import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

/**
 * What changed is drawn one way on every page: a struck old value and an op's sign come from
 * `Change` and `Timeline`. This reads the source and fails when a page draws its own.
 */

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const SHARED_PARTS = new Set(["components/change.tsx", "components/timeline.tsx"]);

const OWN_DRAWING: readonly [name: string, pattern: RegExp][] = [
	["a struck value: use Change.Value or Change.Asked", /\bline-through\b|<(del|ins|s)\b[^:]/],
	["an op's sign: use OpMark or Change.Count", /(?<!Math)\.sign\b/],
];

function sourceFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);
		if (statSync(path).isDirectory()) {
			return sourceFiles(path);
		}
		return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
	});
}

const found = (text: string) =>
	OWN_DRAWING.filter(([, pattern]) => pattern.test(text)).map(([name]) => name);

describe("a change from old to new", () => {
	it("is drawn by the shared parts alone", () => {
		const problems = sourceFiles(SOURCE_ROOT)
			.map((path) => ({ path, name: relative(SOURCE_ROOT, path).replaceAll("\\", "/") }))
			.filter(({ name }) => !SHARED_PARTS.has(name))
			.flatMap(({ path, name }) =>
				found(readFileSync(path, "utf8")).map((problem) => `${name}: ${problem}`),
			);
		expect(problems).toEqual([]);
	});

	it.each<[string, number]>([
		['<span className="line-through">old</span>', 1],
		["<del>old</del>", 1],
		["{OPS[op].sign}", 1],
		["Math.sign(next)", 0],
		["<Change.Value change={change} />", 0],
	])("%s", (text, count) => {
		expect(found(text)).toHaveLength(count);
	});
});
