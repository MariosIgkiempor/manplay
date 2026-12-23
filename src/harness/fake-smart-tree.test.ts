import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
	computedKeySchema,
	namePartSchema,
	type SmartItem,
	type SmartNode,
	type SmartPlace,
	smartFolderIdSchema,
	smartFolderKindSchema,
	smartFolderNameSchema,
	smartTreeSchema,
	TAGS_BY_NAME,
	type TagOrder,
	tagOrderSchema,
} from "#/lib/api.ts";
import { isSmartFold, smartRows } from "#/lib/smart-rows.ts";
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
			nameParts: z.array(namePartSchema),
			folder: smartFolderIdSchema.nullable(),
			pos: z.string().nullable(),
		}),
	),
	tags: z.array(z.object({ uid: z.string(), path: z.string(), hidden: z.boolean() })),
});

/** The cases Rust runs too (`smart_tree.rs`), read through the same schemas as its answers. */
const fixture = z
	.object({
		cases: z.array(
			storedSchema.extend({
				name: z.string(),
				tagOrder: tagOrderSchema.optional(),
				tree: z.array(z.string()),
			}),
		),
		wire: storedSchema.extend({ nodes: smartTreeSchema }),
		computedKeys: z.array(z.object({ key: z.string(), picks: z.array(z.unknown()).nullable() })),
		folderNames: z.array(z.object({ typed: z.string(), kept: z.string().nullable() })),
	})
	.parse(shared);

const resolved = (
	{ folders, lists, tags }: z.infer<typeof storedSchema>,
	tagOrder?: TagOrder,
): SmartNode[] => resolveSmartTree(folders, lists, tags, tagOrder);

const exportListsSchema = z.array(
	z.object({
		origin: z.object({ kind: z.string() }),
		folders: z.array(z.string()),
		name: z.string(),
	}),
);

/** As the cases write a tree: `[folder]`, `[folder: Branch, Branch]`, `<group>`, `list`, `(computed)`. */
function outline(nodes: readonly SmartNode[], depth = 0): string[] {
	const line = (node: SmartNode): string => {
		switch (node.type) {
			case "list":
				return node.label;
			case "computed":
				return `(${node.name})`;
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
		...(isSmartFold(node) ? outline(node.children, depth + 1) : []),
	]);
}

describe("where smart playlists are", () => {
	it.each(fixture.cases.map((c) => [c.name, c] as const))("%s", (_, c) => {
		expect(outline(resolved(c, c.tagOrder))).toEqual(c.tree);
	});

	it("is answered as Rust answers it", () => {
		expect(resolved(fixture.wire)).toEqual(fixture.wire.nodes);
	});
});

describe("a computed playlist's key", () => {
	it.each(fixture.computedKeys)("$key", ({ key, picks }) => {
		expect(computedKeySchema.safeParse(key).success).toBe(picks !== null);
	});
});

describe("a folder's name", () => {
	it.each(fixture.folderNames)("$typed", ({ typed, kept }) => {
		const read = smartFolderNameSchema.safeParse(typed);
		expect(read.success ? read.data : null).toBe(kept);
	});
});

describe("the made-up library's export lists", () => {
	const DRUM_AND_BASS_FIRST = tagOrderSchema.parse(["genre", "genre/drum & bass", "genre/breaks"]);
	const lists = (tagOrder: TagOrder) =>
		exportListsSchema
			.parse(createFakeBackend("full").run("export_lists", { tagOnly: [], tagOrder }).result)
			.map(({ folders, name }) => [...folders, name].join(" › "))
			.filter((name) => /Breaks|Drum & Bass/.test(name));

	it.each([
		[
			"by name",
			TAGS_BY_NAME,
			[
				"Genre › Breaks",
				"Genre › Drum & Bass",
				"By genre › Breaks › Peak",
				"By genre › Drum & Bass › Peak",
			],
		],
		[
			"in the sidebar's order",
			DRUM_AND_BASS_FIRST,
			[
				"Genre › Drum & Bass",
				"Genre › Breaks",
				"By genre › Drum & Bass › Peak",
				"By genre › Breaks › Peak",
			],
		],
	])("are %s", (_, tagOrder, expected) => {
		expect(lists(tagOrder)).toEqual(expected);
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

	/** The user's own smart playlists with the hand-made folders they are in. */
	const own = (backend: FakeBackend) =>
		smartRows(smartTreeSchema.parse(backend.run("smart_tree", {}).result)).flatMap((row) =>
			row.node.type === "list" ? [`${row.within.join(" ")} ${row.key}`] : [],
		);

	it("hold the user's playlists where they were put, whatever is grouped", () => {
		const backend = createFakeBackend("full");
		const before = own(backend);
		const id = backend.run("smart_folder_create", {
			name: "Genres",
			parent: null,
			kind: { kind: "grouped", by: ["Genre"] },
		}).result;
		expect(tree(backend).slice(tree(backend).indexOf("[Genres: Genre]"))).toEqual([
			"[Genres: Genre]",
			"  (Balearic)",
			"  (Breaks)",
			"  <Disco>",
			"    (Disco)",
			"    (No subtags)",
			"    (Nu)",
			"  (Downtempo)",
			"  (Drum & Bass)",
			"  (Electronica)",
			"  <House>",
			"    (House)",
			"    (No subtags)",
			"    (Deep)",
			"    (Progressive)",
			"    (Tech)",
			"  <Techno>",
			"    (Techno)",
			"    (No subtags)",
			"    (Hypnotic)",
			"    (Melodic)",
		]);
		expect(own(backend)).toEqual(before);
		backend.run("smart_folder_set_group_by", { id, by: ["Energy", "Genre"] });
		expect(own(backend)).toEqual(before);
		backend.run("smart_folder_delete", { id });
		expect(own(backend)).toEqual(before);
	});

	it("follow the tags", () => {
		const backend = createFakeBackend("full");
		const id = backend.run("smart_folder_create", {
			name: "Sets",
			parent: null,
			kind: { kind: "grouped", by: ["Sets"] },
		}).result;
		const inside = () => tree(backend).slice(tree(backend).indexOf("[Sets: Sets]") + 1);
		expect([id, inside()]).toEqual(["folder-4", ["  (Friday)", "  (Rooftop)"]]);
		backend.run("create_tag", { name: "Sets/Boat" });
		backend.run("migrate_library_tags", { from: ["Sets/Friday"], to: "Sets/Saturday" });
		expect(inside()).toEqual(["  (Boat)", "  (Rooftop)", "  (Saturday)"]);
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
		expect(tree(backend).slice(tree(backend).indexOf("[Weekend]")).slice(0, 6)).toEqual([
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
