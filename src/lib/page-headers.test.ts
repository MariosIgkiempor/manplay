import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (path: string) => readFileSync(join(SOURCE_ROOT, path), "utf8");

const HEADER_PARTS = [
	"components/page-header.tsx",
	"components/header-tools.tsx",
	"components/header-menu.tsx",
	"components/panel-header.tsx",
];

describe.each(HEADER_PARTS)("%s", (path) => {
	it("leaves search, filter and sort to the bar over the list", () => {
		expect(read(path)).not.toMatch(/<(ListBar|SongsBar|SortMenu|Select)\b/);
	});

	it("draws no filled button", () => {
		const buttons = read(path).match(/<Button\b(?:[^>]|=>)*>/g) ?? [];
		const looks = buttons.filter(
			(button) => !/variant="(outline|ghost)"|\{\.\.\.button\}/.test(button),
		);
		expect(looks).toEqual([]);
	});
});

it("searches and sorts a page's list only from its ListBar", () => {
	const OWNERS = ["components/list-bar.tsx", "components/search-palette.tsx"];
	const offenders = readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
		.map((path) => path.replaceAll("\\", "/"))
		.filter((path) => path.endsWith(".tsx") && !OWNERS.includes(path))
		.filter((path) => /<SortMenu\b|data-page-search/.test(read(path)));
	expect(offenders).toEqual([]);
});
