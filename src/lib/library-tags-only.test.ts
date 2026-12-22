import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));
const OWNER = "lib/use-library-tags.ts";

/** Tags read past `useLibraryTags` come in the backend's order, not the sidebar's. */
it("reads the library's tags for a component only through useLibraryTags", () => {
	const readsTags = /useQuery\(\s*\{[^}]*queryKey:\s*\["tags"\]/;
	const offenders = readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
		.map((path) => path.replaceAll("\\", "/"))
		.filter((path) => /\.tsx?$/.test(path) && !path.includes(".test.") && path !== OWNER)
		.filter((path) => readsTags.test(readFileSync(join(SOURCE_ROOT, path), "utf8")));
	expect(offenders).toEqual([]);
});
