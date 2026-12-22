import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	nameTemplateSchema,
	namingSchema,
	type SmartItem,
	type SmartNode,
	type SmartPlace,
	type SmartRules,
	smartFolderIdSchema,
	smartFolderKindSchema,
	smartFolderNameSchema,
	smartTreeSchema,
} from "#/lib/api.ts";
import { nameParts } from "#/lib/smart-name.ts";
import shared from "#/lib/smart-tree-cases.json" with { type: "json" };
import { createFakeBackend, type FakeBackend } from "./fake-backend.ts";
import { resolveSmartTree } from "./fake-smart-tree.ts";

const storedSchema = z.object({
	folders: z.array(
		z.object({
			id: smartFolderIdSchema,
			name: z.string(),
			parent: smartFolderIdSchema.nullable(),
			pos: z.string().nullable(),
			kind: smartFolderKindSchema,
		}),
	),
	lists: z.array(
		z.object({
			id: z.number(),
			name: z.string(),
			naming: namingSchema,
			rules: z.custom<SmartRules>(),
			folder: smartFolderIdSchema.nullable(),
			pos: z.string().nullable(),
		}),
	),
});

/** The cases Rust runs too (`smart_tree.rs`), read through the same schemas as its answers. */
const fixture = z
	.object({
		templates: z.array(nameTemplateSchema),
		cases: z.array(storedSchema.extend({ name: z.string(), tree: z.array(z.string()) })),
		wire: storedSchema.extend({ nodes: smartTreeSchema }),
		folderNames: z.array(z.object({ typed: z.string(), kept: z.string().nullable() })),
	})
	.parse(shared);

function resolved({ folders, lists }: z.infer<typeof storedSchema>): SmartNode[] {
	const named = lists.map((list) => ({
		...list,
		nameParts: nameParts(list.rules, list.naming, fixture.templates) ?? [{ text: list.name }],
	}));
	return resolveSmartTree(folders, named, fixture.templates);
}

/** As the cases write a tree: `[folder]`, `[folder: Branch, Branch]`, `<group>`, `list`. */
function outline(nodes: readonly SmartNode[], depth = 0): string[] {
	const line = (node: SmartNode): string => {
		switch (node.type) {
			case "list":
				return node.label;
			case "group":
				return `<${node.name}>`;
			case "folder":
				return node.kind.kind === "hand"
					? `[${node.name}]`
					: `[${node.name}: ${node.kind.by.join(", ")}]`;
		}
	};
	return nodes.flatMap((node) => [
		"  ".repeat(depth) + line(node),
		...(node.type === "list" ? [] : outline(node.children, depth + 1)),
	]);
}

describe("where smart playlists are", () => {
	it.each(fixture.cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
		expect(outline(resolved(c))).toEqual(c.tree);
	});

	it("is answered as Rust answers it", () => {
		expect(resolved(fixture.wire)).toEqual(fixture.wire.nodes);
	});
});

describe("a folder's name", () => {
	it.each(fixture.folderNames)("$typed", ({ typed, kept }) => {
		const read = smartFolderNameSchema.safeParse(typed);
		expect(read.success ? read.data : null).toBe(kept);
	});
});

describe("the made-up library's folders", () => {
	const tree = (backend: FakeBackend) =>
		outline(smartTreeSchema.parse(backend.run("smart_tree", {}).result));
	const BY_GENRE = "folder-1";
	const WEEKEND = "folder-2";
	const ROOFTOP = "folder-3";
	const NEW_THIS_MONTH: SmartItem = { kind: "list", id: 1 };
	const HOUSE_WARM_UP: SmartItem = { kind: "list", id: 5 };
	const folder = (id: string): SmartItem => ({ kind: "folder", id: smartFolderIdSchema.parse(id) });

	it("have two levels of groups, and a folder in a folder", () => {
		expect(tree(createFakeBackend("full"))).toEqual([
			"New This Month",
			"[By genre: Genre, Energy]",
			"  <House>",
			"    <Peak>",
			"      House + Peak",
			"      Vocal",
			"    <Warm-up>",
			"      House + Warm-up",
			"    House 120–126",
			"  <Techno>",
			"    <Build>",
			"      Techno + Build",
			"    <Peak>",
			"      Techno + Peak",
			"    Techno",
			"[Weekend]",
			"  [Rooftop]",
			"    Disco + Vocal",
			"  Peak, no vocals",
		]);
	});

	it("can be made, renamed, filled and deleted", () => {
		const backend = createFakeBackend("full");
		const id = backend.run("smart_folder_create", {
			name: " Friday ",
			parent: WEEKEND,
			kind: { kind: "hand" },
		}).result as string;
		backend.run("smart_folder_rename", { id, name: "Saturday" });
		backend.run("smart_item_move", { item: HOUSE_WARM_UP, parent: id, place: { at: "last" } });
		const place: SmartPlace = { at: "before", item: folder(ROOFTOP) };
		backend.run("smart_item_move", { item: folder(id), parent: WEEKEND, place });
		expect(tree(backend).slice(-6)).toEqual([
			"[Weekend]",
			"  [Saturday]",
			"    House + Warm-up",
			"  [Rooftop]",
			"    Disco + Vocal",
			"  Peak, no vocals",
		]);
		backend.run("smart_folder_delete", { id: WEEKEND });
		backend.run("smart_folder_delete", { id: BY_GENRE });
		expect(tree(backend).filter((line) => /^\S/.test(line))).toEqual(
			expect.arrayContaining(["New This Month", "[Saturday]", "[Rooftop]", "House + Peak"]),
		);
	});

	it.each<[string, SmartItem, string | null, SmartPlace, string]>([
		["into a Group by folder", NEW_THIS_MONTH, BY_GENRE, { at: "last" }, "filled by its tags"],
		["a claimed list to the top", HOUSE_WARM_UP, null, { at: "first" }, "By genre"],
		["a folder into one below it", folder(WEEKEND), ROOFTOP, { at: "last" }, "inside itself"],
		[
			"beside something that is elsewhere",
			NEW_THIS_MONTH,
			null,
			{ at: "after", item: folder(ROOFTOP) },
			"no longer there",
		],
	])("refuse %s", (_, item, parent, place, says) => {
		const backend = createFakeBackend("full");
		const before = tree(backend);
		expect(() => backend.run("smart_item_move", { item, parent, place })).toThrow(says);
		expect(tree(backend)).toEqual(before);
	});
});
