import { readFileSync } from "node:fs";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
	Control,
	EditHistoryEntry,
	ExportSelection,
	ImportFolderId,
	NameTemplate,
	SmartListing,
	SmartNode,
	SmartRules,
	Tag,
	UsbDiff,
	UsbDrive,
	UsbLibrary,
} from "#/lib/api.ts";
import { parseChord } from "#/lib/shortcuts.ts";
import { smartRows } from "#/lib/smart-rows.ts";
import { keepTagKeys, NO_TAG_KEYS, setTagKey, tagOnKey } from "#/lib/tag-keys.ts";
import type { ChapterId } from "#/lib/tutorial.ts";
import {
	createFakeBackend,
	DRIVE_ON_THE_PHONE,
	type FakeBackend,
	PHONE_STARTS_CHAPTER,
	SCENARIOS,
	type Scenario,
} from "./fake-backend.ts";
import { DOWNLOADS_FOLDER, NAS_TARGET_ID, R2_TARGET_ID, USB_MOUNT } from "./fake-places.ts";

/** The fake backend only helps while the app accepts what it answers: every answer below goes
 * through the same zod schemas in `api.ts` that check the real backend's. */

// Made before the imports: the fake backend checks the made-up controller's controls with
// `api.ts`'s schemas, so importing it loads `api.ts`, and with it the mocked `invoke`.
const invoke = vi.hoisted(() =>
	vi.fn((command: string, args?: Record<string, unknown>) => {
		const answer = backend.run(command, args ?? {});
		return answer.handled
			? Promise.resolve(answer.result)
			: Promise.reject(new Error(`no fake for ${command}`));
	}),
);
let backend: FakeBackend = createFakeBackend("full");
vi.mock("@tauri-apps/api/core", () => ({ invoke, convertFileSrc: (path: string) => path }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn() }));

const api = await import("#/lib/api.ts");

const FOLDER_ID = 1 as ImportFolderId;
const ADD_OPTIONS = { convertAac: false, autoImport: false };

const NO_RULES: SmartRules = { match: "all", rows: [] };

const READS: [name: string, read: () => Promise<unknown>][] = [
	["listTracks", () => api.listTracks()],
	["thisDevice", () => api.thisDevice()],
	["unsentChanges", () => api.unsentChanges()],
	["systemPlayer.state", () => api.systemPlayer.state()],
	["analysisSettings", () => api.analysisSettings()],
	["analysisFailures", () => api.analysisFailures()],
	["getLibraryRoot", () => api.getLibraryRoot()],
	["libraryStatus", () => api.libraryStatus()],
	["listMissing", () => api.listMissing()],
	["listDuplicates", () => api.listDuplicates()],
	["listCarryCandidates", () => api.listCarryCandidates()],
	["listPlaylists", () => api.listPlaylists()],
	["playlistTracks", () => api.playlistTracks(1)],
	["listTags", () => api.listTags()],
	["getDefaultScope", () => api.getDefaultScope()],
	["tailscaleStatus", () => api.tailscaleStatus()],
	["driveList", () => api.driveList("tail1234.ts.net", "studio-nas", [])],
	["listSyncTargets", () => api.listSyncTargets()],
	["backupViews", () => api.backupViews()],
	["restoreView", () => api.restoreView()],
	["restoreContents", () => api.restoreContents(R2_TARGET_ID)],
	["libsyncInspect", () => api.libsyncInspect(NAS_TARGET_ID)],
	["getDeviceName", () => api.getDeviceName()],
	["jellyfinSettings", () => api.jellyfinSettings(NAS_TARGET_ID)],
	["probeJellyfin", () => api.probeJellyfin({ targetId: NAS_TARGET_ID, url: "http://nas" })],
	["checkJellyfinSongs", () => api.checkJellyfinSongs(NAS_TARGET_ID)],
	["jellyfinDestinations", () => api.jellyfinDestinations()],
	["jellyfinPlan", () => api.jellyfinPlan(NAS_TARGET_ID, api.TAGS_BY_NAME)],
	["jellyfinServerPlaylists", () => api.jellyfinServerPlaylists(NAS_TARGET_ID)],
	["syncHistory", () => api.syncHistory(50)],
	["activityHistory", () => api.activityHistory("import:1", 50)],
	["syncScans", () => api.syncScans()],
	["syncScan", () => api.syncScan(NAS_TARGET_ID)],
	["serviceFlags", () => api.serviceFlags()],
	["rekordboxStatus", () => api.rekordboxStatus()],
	["rekordboxLibrary", () => api.rekordboxLibrary()],
	["rekordboxSelection", () => api.rekordboxSelection()],
	["smartPlaylists", () => api.smartPlaylists()],
	["smartTree", () => api.smartTree(api.TAGS_BY_NAME)],
	["smartPlaylistPreview", () => api.smartPlaylistPreview(NO_RULES)],
	["smartLocalTags", () => api.smartLocalTags(NO_RULES)],
	["sharePreview", () => api.sharePreview("playlist", 1)],
	["privatePreview", () => api.privatePreview("playlist", 1)],
	["listClashes", () => api.listClashes()],
	["clashCombinePreview", () => api.clashCombinePreview(1)],
	["listRecentlyDeleted", () => api.listRecentlyDeleted()],
	["libsyncStatus", () => api.libsyncStatus()],
	["listLibraryChanges", () => api.listLibraryChanges()],
	["listFileRemovals", () => api.listFileRemovals()],
	["keepFileRemovals", () => api.keepFileRemovals(["removed-1"])],
	["getStreamedSongs", () => api.getStreamedSongs()],
	["removeUnavailableStreamedSongs", () => api.removeUnavailableStreamedSongs()],
	["applyFileRemovals", () => api.applyFileRemovals(["removed-2"])],
	["listRemovedSongs", () => api.listRemovedSongs()],
	["restoreRemovedSongs", () => api.restoreRemovedSongs(["gone-1"])],
	["undoLibraryChanges", () => api.undoLibraryChanges(1)],
	["fsList", () => api.fsList("/Users/dj/Music/Library")],
	["fsDirSizes", () => api.fsDirSizes("/Users/dj/Music/Library")],
	["clipboardReadText", () => api.clipboardReadText()],
	["pickerPlaces", () => api.pickerPlaces()],
	["pickerList", () => api.pickerList("/Users/dj/Pictures")],
	["pickerList in the library", () => api.pickerList("/Users/dj/Music/Library")],
	["pickerMakeDir", () => api.pickerMakeDir("/Users/dj/Music", "New set")],
	["pickerReadImage", () => api.pickerReadImage("/Users/dj/Pictures/Homework.jpg")],
	["remoteList", () => api.remoteList(NAS_TARGET_ID, [])],
	["remoteDirSizes", () => api.remoteDirSizes(NAS_TARGET_ID, [])],
	["auditLibrary", () => api.auditLibrary()],
	["tagsRead", () => api.tagsRead("/Users/dj/Music/Library")],
	["tagValues", () => api.tagValues("genre")],
	["tagsPreview", () => api.tagsPreview("/Users/dj/Music/Library", {})],
	["getLibraryView", () => api.getLibraryView()],
	["getPanelTabs", () => api.getPanelTabs()],
	["getUiSetting", () => api.getUiSetting("sort")],
	["getTagClipboard", () => api.getTagClipboard()],
	["importFolders", () => api.importFolders()],
	["importAddFolder", () => api.importAddFolder(DOWNLOADS_FOLDER, ADD_OPTIONS)],
	["importScan", () => api.importScan(FOLDER_ID)],
	["importCached", () => api.importCached(FOLDER_ID)],
	["usbDrives", () => api.usbDrives()],
	["usbLibrary", () => api.usbLibrary(USB_MOUNT)],
	["usbFormats", () => api.usbFormats(USB_MOUNT)],
	["usbBackups", () => api.usbBackups(USB_MOUNT)],
	["usbExportSelection", () => api.usbExportSelection("usb-7C2A-11F0")],
	["usbExportPreview", () => api.usbExportPreview(USB_MOUNT, DEFAULT_SELECTION, api.TAGS_BY_NAME)],
	["exportWordTags", () => api.exportWordTags(DEFAULT_SELECTION, api.TAGS_BY_NAME)],
	["exportLists", () => api.exportLists(["Genre"], api.TAGS_BY_NAME)],
	["exportListSongs", () => api.exportListSongs({ kind: "tag", name: "Genre" }, [])],
	["exportToUsb", () => api.exportToUsb(USB_MOUNT, DEFAULT_SELECTION, api.TAGS_BY_NAME)],
	["trackAnalysis", () => api.trackAnalysis(1)],
	["trackCues", () => api.trackCues(1)],
	["editTrackCues", () => api.editTrackCues(1, [{ kind: "pad", pad: 0, cue: null }])],
	["listDifferingCues", () => api.listDifferingCues()],
	["performStart", () => api.performStart(api.AUTOMATIC_OUTPUT)],
	["performOutputs", () => api.performOutputs()],
];

const DEFAULT_SELECTION = await api.rekordboxSelection();

describe.each(SCENARIOS)("the %s scenario", (scenario) => {
	beforeEach(() => {
		backend = createFakeBackend(scenario);
	});

	it.each(READS)("answers %s in the shape the app accepts", async (_name, read) => {
		await expect(read()).resolves.toBeDefined();
	});
});

describe("commands", () => {
	const source = readFileSync(new URL("../lib/api.ts", import.meta.url), "utf8");
	const called = [
		...new Set([...source.matchAll(/invoke(?:<[^>]+>)?\(\s*"([^"]+)"/g)].map((m) => m[1])),
	];

	it("finds the commands api.ts calls", () => {
		expect(called.length).toBeGreaterThan(100);
	});

	it.each(called)("has an answer for %s", (command) => {
		expect(createFakeBackend("full").knows(command ?? "")).toBe(true);
	});
});

describe("edits", () => {
	beforeEach(() => {
		backend = createFakeBackend("full");
	});

	it("shows a new playlist and the songs added to it", async () => {
		const id = await api.createPlaylist("Test set");
		await api.addToPlaylist(id, [1, 2]);
		const created = (await api.listPlaylists()).find((playlist) => playlist.id === id);
		expect(created).toMatchObject({ name: "Test set", trackCount: 2 });
		expect((await api.playlistTracks(id)).map((track) => track.id)).toEqual([1, 2]);
	});

	it("counts a tag's songs as they are tagged and untagged", async () => {
		await api.tagTracks("Sets/Test", [1, 2, 3]);
		await api.untagTrack("Sets/Test", 2);
		const tag = (await api.listTags()).find((candidate) => candidate.name === "Sets/Test");
		expect(tag?.trackCount).toBe(2);
	});

	it.each([
		{ to: "Style/House", gone: "Genre/House", now: "Style/House/Deep" },
		{ to: "Genre/Techno", gone: "Genre/House", now: "Genre/Techno/Deep" },
		{ to: null, gone: "Genre/House", now: null },
	])("moves a tag and its subtags to $to", async ({ to, gone, now }) => {
		const before = (await api.listTracks()).filter((t) => t.tags.includes("Genre/House/Deep"));
		await api.migrateLibraryTags(["Genre/House"], to);
		const names = (await api.listTags()).map((tag) => tag.name);
		expect(names.some((name) => name === gone || name.startsWith(`${gone}/`))).toBe(false);
		const tracks = await api.listTracks();
		for (const song of before) {
			const tags = tracks.find((t) => t.id === song.id)?.tags ?? [];
			expect(tags.some((tag) => tag.startsWith(gone))).toBe(false);
			if (now !== null) {
				expect(tags).toContain(now);
				expect(names).toContain(now);
			}
		}
	});

	it("keeps a renamed tag's id, icon and smart playlists, and its quick-tag key by its id", async () => {
		const tagNamed = async (name: string) =>
			(await api.listTags()).find((tag) => tag.name === name);
		const before = await tagNamed("Genre/House");
		if (before === undefined) {
			throw new Error("the made-up library has Genre/House");
		}
		const chord = parseChord("Digit1");
		if (chord === null) {
			throw new Error("Digit1 is a key");
		}
		const keys = setTagKey(NO_TAG_KEYS, before.id, chord);
		await api.setTagIcon(before.id, { kind: "emoji", emoji: "🏠" });
		const asking = async (name: string) =>
			(await api.smartPlaylists())
				.filter((smart) =>
					smart.rules.rows.some((row) => row.kind === "tags" && row.tags.includes(name)),
				)
				.map((smart) => smart.id);
		const askedBefore = await asking("Genre/House");
		expect(askedBefore.length).toBeGreaterThan(0);

		await api.migrateLibraryTags(["Genre"], "Style");

		const after = await tagNamed("Style/House");
		expect(after).toEqual({
			...before,
			name: "Style/House",
			icon: { kind: "emoji", emoji: "🏠" },
		});
		expect(await asking("Style/House")).toEqual(askedBefore);
		const ids = new Set((await api.listTags()).map((tag) => tag.id));
		expect(tagOnKey(keepTagKeys(keys, ids), chord)).toBe(after?.id);
	});

	it("keeps the tag that has the name when another is merged into it", async () => {
		const target = (await api.listTags()).find((tag) => tag.name === "Genre/Techno");
		await api.migrateLibraryTags(["Genre/House"], "Genre/Techno");
		const merged = (await api.listTags()).filter((tag) => tag.name === "Genre/Techno");
		expect(merged.map((tag) => tag.id)).toEqual([target?.id]);
	});

	it("looks tags up only once the lookup service is switched on", async () => {
		const library = await api.getLibraryRoot();
		await expect(api.tagsLookup(library ?? "", false)).rejects.toThrow("Tag lookup is off");
		await api.setServiceEnabled("lookup", true);
		expect(await api.serviceFlags()).toMatchObject({ lookup: "on" });
		const songs = await api.tagsLookup(library ?? "", false);
		expect(new Set(songs.map((song) => song.outcome.kind))).toEqual(
			new Set(["matched", "noMatch"]),
		);
		const cover = songs.flatMap((song) =>
			song.outcome.kind === "matched" ? (song.outcome.candidates[0]?.cover ?? []) : [],
		)[0];
		expect(cover).toBeDefined();
		if (cover) {
			await expect(api.tagsLookupCover([library ?? ""], cover)).resolves.toBeDefined();
		}
		const found = await api.coverSearch(library ?? "", false);
		expect(found.options.length).toBeGreaterThan(0);
	});

	it("moves a folder dropped into another, and takes trashed files out of the library", async () => {
		const root = (await api.getLibraryRoot()) ?? "";
		const [first, second] = (await api.fsList(root)).filter((entry) => entry.isDir);
		if (first === undefined || second === undefined) {
			throw new Error("the library needs two folders");
		}
		await api.fsMove([`${root}/${second.name}`], `${root}/${first.name}`);
		const names = (await api.fsList(root)).map((entry) => entry.name);
		expect(names).not.toContain(second.name);
		expect((await api.fsList(`${root}/${first.name}`)).map((entry) => entry.name)).toContain(
			second.name,
		);
		await api.fsTrash([`${root}/${first.name}`]);
		expect((await api.fsList(root)).map((entry) => entry.name)).not.toContain(first.name);
	});

	it("lists deleted songs as removed for everyone, and puts them back", async () => {
		const [track] = await api.listTracks();
		if (track === undefined) {
			throw new Error("the library needs a song");
		}
		await api.fsTrash([track.path]);
		const [removed] = await api.listRemovedSongs();
		expect(removed?.title).toBe(track.title);
		const report = await api.restoreRemovedSongs([removed?.audioFp ?? ""]);
		expect(report).toEqual({ restored: 1, gone: [] });
		expect((await api.listTracks()).map((t) => t.path)).toContain(track.path);
	});

	it("hides a playlist and brings it back", async () => {
		await api.setItemHidden("playlist", 1, true);
		expect((await api.listPlaylists()).find((p) => p.id === 1)?.hidden).toBe(true);
		await api.setItemHidden("playlist", 1, false);
		expect((await api.listPlaylists()).find((p) => p.id === 1)?.hidden).toBe(false);
	});

	it("keeps a display setting", async () => {
		await api.setUiSetting("sort", { key: "bpm", desc: true });
		expect(await api.getUiSetting("sort")).toEqual({ key: "bpm", desc: true });
	});
});

describe("the tutorial's library, by the chapter it starts at", () => {
	it.each<[ChapterId, boolean, boolean, boolean]>([
		["home", false, false, false],
		["import", true, false, false],
		["cleanUp", true, true, false],
		["analyse", true, true, false],
		["grid", true, true, true],
		["perform", true, true, true],
		["export", true, true, true],
	])("%s: folder chosen %s, songs in %s, analysed %s", (start, chosen, imported, analysed) => {
		const tutorial = createFakeBackend("tutorial", start);
		const tracks = tutorial.run("list_tracks", {}).result as { analyzed: boolean }[];
		expect(tutorial.run("get_library_root", {}).result !== null).toBe(chosen);
		expect(tracks.length > 0).toBe(imported);
		expect(tracks.length > 0 && tracks.every((track) => track.analyzed)).toBe(analysed);
	});
});

describe("the tutorial's library on an iPhone", () => {
	const phoneAt = (start: ChapterId) => createFakeBackend("tutorial", start, "iphone");
	const songsOf = (phone: FakeBackend) =>
		phone.run("list_tracks", {}).result as { fileState: string; analyzed: boolean }[];
	const removedOf = (from: FakeBackend) =>
		from.run("list_removed_songs", {}).result as { here: boolean }[];

	it.each<ChapterId>([
		"listen",
		"organise",
		"quickTag",
		"share",
		"export",
	])("streams a finished library at %s, with no folder", (start) => {
		const phone = phoneAt(start);
		expect(phone.run("get_library_root", {}).result).toBeNull();
		expect(songsOf(phone).length).toBeGreaterThan(5);
		expect(songsOf(phone).every((song) => song.fileState === "streamed" && song.analyzed)).toBe(
			true,
		);
	});

	it.each<[ChapterId, number]>([
		["listen", 0],
		["organise", 0],
		["share", 1],
	])("at %s, songs the computer deleted: %i", (start, deleted) => {
		const removed = removedOf(phoneAt(start));
		expect(removed.map((song) => song.here)).toEqual(new Array(deleted).fill(false));
	});

	it("brings the song to restore to the computer beside it, as one deleted there", () => {
		const computer = createFakeBackend("tutorial", "share", "computer");
		expect(removedOf(computer)).toEqual([]);
		computer.run(PHONE_STARTS_CHAPTER, { chapter: "share" });
		expect(removedOf(computer).map((song) => song.here)).toEqual([true]);
	});

	it("shows the phone what is on the drive it shares with the computer", () => {
		const computer = createFakeBackend("tutorial", "export", "computer");
		const hasLibrary = () =>
			(computer.run(DRIVE_ON_THE_PHONE, {}).result as { hasLibrary: boolean }).hasLibrary;
		computer.run("usb_eject", { mount: USB_MOUNT });
		expect(hasLibrary()).toBe(false);
		computer.run("export_to_usb", { mount: USB_MOUNT, selection: DEFAULT_SELECTION });
		expect(hasLibrary()).toBe(true);
	});

	it("changes no library but the tutorial's", () => {
		const computer = createFakeBackend("full");
		const before = computer.fingerprint();
		computer.run(PHONE_STARTS_CHAPTER, { chapter: "quickTag" });
		expect(computer.fingerprint()).toBe(before);
	});
});

describe("the tutorial's clean-up chapter", () => {
	interface Song {
		id: number;
		path: string;
		title: string;
		artist: string;
		album: string;
	}
	interface Lookup {
		path: string;
		outcome: { kind: string; candidates?: { changes: { field: string; to: string }[] }[] };
	}
	const songsOf = (tutorial: FakeBackend) => tutorial.run("list_tracks", {}).result as Song[];
	const messySongOf = (tutorial: FakeBackend) =>
		songsOf(tutorial).find((song) => song.album === "");
	const lookingUp = (start: ChapterId) => {
		const tutorial = createFakeBackend("tutorial", start);
		tutorial.run("set_service_enabled", { id: "lookup", enabled: true });
		return tutorial;
	};

	it.each<[ChapterId, number, number]>([
		["import", 0, 0],
		["cleanUp", 1, 1],
		["organise", 0, 0],
		["export", 0, 0],
	])("%s: %i messy song, %i pair of duplicates", (start, messy, pairs) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(songsOf(tutorial).filter((song) => song.album === "")).toHaveLength(messy);
		const duplicates = tutorial.run("list_duplicates", {}).result as unknown[];
		expect(duplicates).toHaveLength(pairs);
	});

	it("shows the messy song first in a Songs list sorted by artist", () => {
		const tutorial = createFakeBackend("tutorial", "cleanUp");
		const [first] = [...songsOf(tutorial)].sort(
			(a, b) =>
				a.artist.localeCompare(b.artist) ||
				a.album.localeCompare(b.album) ||
				a.path.localeCompare(b.path),
		);
		expect(first?.album).toBe("");
		expect(tutorial.run("get_library_view", {}).result).toBe("songs");
	});

	it("looks up the messy song's title, artist and album, and writes what is taken", () => {
		const tutorial = lookingUp("cleanUp");
		const messy = messySongOf(tutorial);
		const found = tutorial.run("tags_lookup", { paths: [messy?.path] }).result as Lookup[];
		const changes = found[0]?.outcome.candidates?.[0]?.changes ?? [];
		expect(changes.map((change) => change.field)).toEqual(["title", "artist", "album"]);

		const edits = Object.fromEntries(changes.map((change) => [change.field, change.to]));
		tutorial.run("tags_write_many", { items: [{ path: messy?.path, edits }] });
		const written = songsOf(tutorial).find((song) => song.id === messy?.id);
		expect([written?.title, written?.artist, written?.album]).toEqual(Object.values(edits));
		expect(messySongOf(tutorial)).toBeUndefined();
	});

	it.each<[string, Record<string, string>, string, string | undefined]>([
		["a title", { title: "New title" }, "title", "New title"],
		["an album", { album: "New album" }, "album", "New album"],
		["a label, kept in the other fields", { label: "A label" }, "label", "A label"],
	])("tags_write sets %s", (_, edits, field, expected) => {
		const tutorial = createFakeBackend("tutorial", "cleanUp");
		const [song] = songsOf(tutorial);
		tutorial.run("tags_write", { paths: [song?.path], edits });
		const read = tutorial.run("tags_read", { paths: [song?.path] }).result as {
			fields: Record<string, { value: string | null }>;
		};
		expect(read.fields[field]?.value).toBe(expected);
	});

	it("changes a song's picture when a looked-up cover is used", () => {
		const tutorial = createFakeBackend("tutorial", "cleanUp");
		const messy = messySongOf(tutorial);
		expect(tutorial.coverOf(String(messy?.id))).toBeNull();
		const release = "22222222-2222-4222-8222-000000000000";
		tutorial.run("tags_lookup_cover", { paths: [messy?.path], release });
		expect(tutorial.coverOf(String(messy?.id))).toBe(release);
		expect(tutorial.coverOf("not-a-song")).toBeUndefined();
	});

	it("empties the duplicates once the spare copy is moved to the Trash", () => {
		const tutorial = createFakeBackend("tutorial", "cleanUp");
		const [group] = tutorial.run("list_duplicates", {}).result as {
			tracks: { path: string }[];
		}[];
		const [keep, spare] = group?.tracks ?? [];
		tutorial.run("trash_duplicates", {
			groups: [{ keep: keep?.path, trash: [spare?.path] }],
		});
		expect(tutorial.run("list_duplicates", {}).result).toEqual([]);
	});
});

describe("the tutorial's organise chapter", () => {
	interface Counted {
		id: number;
		trackCount: number;
	}
	const listed = (tutorial: FakeBackend, command: string) =>
		tutorial.run(command, {}).result as Counted[];

	it.each<[ChapterId, number, number, number]>([
		["cleanUp", 0, 0, 0],
		["organise", 0, 0, 0],
		["group", 8, 1, 2],
		["export", 8, 1, 2],
	])("%s: %i tags, %i playlists, %i smart playlists waiting", (start, tags, playlists, smart) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(listed(tutorial, "list_tags")).toHaveLength(tags);
		expect(listed(tutorial, "list_playlists")).toHaveLength(playlists);
		expect(tutorial.run("smart_playlists", {}).result).toHaveLength(smart);
	});

	it("leaves one song in its tag, the first of the tags, and in its playlist", () => {
		const tutorial = createFakeBackend("tutorial", "analyse");
		const made = [listed(tutorial, "list_tags")[0], ...listed(tutorial, "list_playlists")];
		expect(made).toEqual([
			expect.objectContaining({ id: 1, name: "Warm-up", trackCount: 1 }),
			expect.objectContaining({ name: "First set", trackCount: 1 }),
		]);
	});

	it("leaves the smart playlist its step makes: named after the one tag it asks for", () => {
		const [made] = createFakeBackend("tutorial", "backUp").run("smart_playlists", {})
			.result as SmartListing[];
		expect(made).toMatchObject({ name: "Warm-up", scope: "shared" });
	});

	it("tags a song and fills a playlist as the steps ask", () => {
		const tutorial = createFakeBackend("tutorial", "organise");
		const [song] = tutorial.run("list_tracks", {}).result as { id: number }[];
		tutorial.run("create_tag", { name: "Opener" });
		tutorial.run("tag_tracks", { name: "Opener", trackIds: [song?.id] });
		const playlist = tutorial.run("create_playlist", { name: "Set", scope: "shared" })
			.result as number;
		tutorial.run("add_to_playlist", { playlistId: playlist, trackIds: [song?.id] });
		expect(listed(tutorial, "list_tags").map((tag) => tag.trackCount)).toEqual([1]);
		expect(listed(tutorial, "list_playlists").map((entry) => entry.trackCount)).toEqual([1]);
	});
});

describe("the tutorial's tidy the sidebar chapter", () => {
	const tagsOf = (tutorial: FakeBackend) => tutorial.run("list_tags", {}).result as Tag[];
	const smartOf = (tutorial: FakeBackend) =>
		tutorial.run("smart_playlists", {}).result as SmartListing[];
	const startGroup = (tutorial: FakeBackend) =>
		tutorial.run("tutorial_start_chapter", { chapter: "group" });
	/** Each row by its name, a folder's or group's followed by what it holds. */
	const outline = (nodes: readonly SmartNode[]): unknown[] =>
		nodes.flatMap((node) => {
			const name = node.type === "list" ? node.label : node.name;
			return "children" in node ? [name, outline(node.children)] : [name];
		});
	const treeOf = (tutorial: FakeBackend) =>
		outline(tutorial.run("smart_tree", {}).result as SmartNode[]);
	const groupByGenre = (tutorial: FakeBackend) =>
		tutorial.run("smart_folder_create", {
			name: "By Genre",
			kind: { kind: "grouped", by: ["Genre"] },
			parent: null,
		});
	const historyOf = (tutorial: FakeBackend) =>
		tutorial.run("edit_history", { query: {} }).result as EditHistoryEntry[];

	it("starts sorted by genre, with a smart playlist named after two tags", () => {
		const tutorial = createFakeBackend("tutorial", "group");
		expect(smartOf(tutorial).map((smart) => smart.name)).toEqual(["Warm-up", "House + Peak"]);
		for (const { rules } of smartOf(tutorial)) {
			const { trackIds } = tutorial.run("smart_playlist_preview", { rules }).result as {
				trackIds: number[];
			};
			expect(trackIds.length).toBeGreaterThan(0);
		}
	});

	it("sorts a library the chapters before were walked on, once, and leaves what is in it", () => {
		const tutorial = createFakeBackend("tutorial", "organise");
		const [song] = tutorial.run("list_tracks", {}).result as { id: number }[];
		tutorial.run("tag_tracks", { name: "genre", trackIds: [song?.id] });
		startGroup(tutorial);
		startGroup(tutorial);
		expect(tagsOf(tutorial).map(({ id, name }) => [id, name])).toEqual([
			[1, "genre"],
			[2, "Energy"],
			[3, "Genre/House"],
			[4, "Genre/House/Deep"],
			[5, "Genre/Techno"],
			[6, "Energy/Peak"],
			[7, "Vocal"],
		]);
		expect(tagsOf(tutorial)[0]?.trackCount).toBeGreaterThan(40);
		expect(smartOf(tutorial)).toHaveLength(1);
	});

	it.each<ChapterId>(["organise", "quickTag"])("brings nothing as %s starts", (chapter) => {
		const tutorial = createFakeBackend("tutorial", "organise");
		tutorial.run("tutorial_start_chapter", { chapter });
		expect(tagsOf(tutorial)).toEqual([]);
	});

	it("fills a folder grouped by genre from the tags, the person's own playlists left in place", () => {
		const tutorial = createFakeBackend("tutorial", "group");
		groupByGenre(tutorial);
		expect(treeOf(tutorial)).toEqual([
			"House + Peak",
			"Warm-up",
			"By Genre",
			["House", ["House", "No subtags", "Deep"], "Techno"],
		]);
		for (const { node } of smartRows(tutorial.run("smart_tree", {}).result as SmartNode[])) {
			if (node.type === "computed") {
				const { trackIds } = tutorial.run("smart_playlist_preview", { rules: node.rules })
					.result as { trackIds: number[] };
				expect(trackIds.length, node.name).toBeGreaterThan(0);
			}
		}
	});

	it("leaves later chapters what its steps make", () => {
		const walked = createFakeBackend("tutorial", "group");
		groupByGenre(walked);
		const house = tagsOf(walked).find((tag) => tag.name === "Genre/House");
		walked.run("set_tag_icon", { id: house?.id, icon: { kind: "emoji", emoji: "🔥" } });
		const [template] = walked.run("name_templates", {}).result as NameTemplate[];
		const named = smartOf(walked).find((smart) => smart.name === "House + Peak");
		const naming = { kind: "template", template: template?.id, icons: false };
		walked.run("smart_playlist_save", { playlist: { ...named, naming } });

		const later = createFakeBackend("tutorial", "quickTag");
		expect(tagsOf(later)).toEqual(tagsOf(walked));
		expect(smartOf(later)).toEqual(
			expect.arrayContaining([expect.objectContaining({ name: "Peak House", naming })]),
		);
		expect(treeOf(later)).toEqual(treeOf(walked));
	});

	it("keeps what it brings out of History, which tells what the person did", () => {
		const names = historyOf(createFakeBackend("tutorial", "export")).map((edit) => edit.itemName);
		expect(names).toContain("Warm-up");
		expect(names).not.toContain("Genre/House");
		expect(names).not.toContain("Peak House");
	});
});

describe("the tutorial's analyse chapter", () => {
	interface Analysed {
		analyzed: boolean;
		bpm: number | null;
		key: string | null;
	}
	const songsOf = (tutorial: FakeBackend) => tutorial.run("list_tracks", {}).result as Analysed[];

	it.each<[ChapterId, boolean]>([
		["analyse", false],
		["grid", true],
		["export", true],
	])("%s: songs analysed %s, with BPM and key found when they are", (start, analysed) => {
		const songs = songsOf(createFakeBackend("tutorial", start));
		expect(songs.every((song) => song.analyzed)).toBe(analysed);
		expect(songs.some((song) => song.bpm !== null && song.key !== null)).toBe(analysed);
	});

	it("has no failures to show before the songs are analysed", () => {
		const tutorial = createFakeBackend("tutorial", "analyse");
		expect(tutorial.run("analysis_failures", {}).result).toEqual([]);
	});

	it("works through the songs one at a time, then leaves none to analyse", () => {
		const tutorial = createFakeBackend("tutorial", "analyse");
		const total = songsOf(tutorial).length;
		const run = tutorial.analysisRun({});
		expect(run?.paths).toHaveLength(total);
		run?.finishSong(0);
		expect(songsOf(tutorial).filter((song) => song.analyzed)).toHaveLength(1);
		for (let index = 1; index < total; index += 1) {
			run?.finishSong(index);
		}
		expect(songsOf(tutorial).every((song) => song.analyzed)).toBe(true);
		expect(tutorial.analysisRun({})?.paths).toEqual([]);
	});

	it("has no timed analysis outside the tutorial", () => {
		expect(createFakeBackend("full").analysisRun({})).toBeNull();
	});
});

describe("the tutorial's grid chapter", () => {
	interface Gridded {
		id: number;
		edited: { grid: boolean };
	}
	interface KeptCue {
		slot: number | null;
	}
	const songsOf = (tutorial: FakeBackend) => tutorial.run("list_tracks", {}).result as Gridded[];
	const cuesOf = (tutorial: FakeBackend, trackId: number) =>
		tutorial.run("track_cues", { trackId }).result as KeptCue[];

	it.each<[ChapterId, number, number]>([
		["grid", 0, 0],
		["backUp", 1, 1],
		["export", 1, 1],
	])("%s: %s songs with an edited grid, %s with a cue", (start, editedGrids, withCues) => {
		const tutorial = createFakeBackend("tutorial", start);
		const songs = songsOf(tutorial);
		expect(songs.filter((song) => song.edited.grid)).toHaveLength(editedGrids);
		expect(songs.filter((song) => cuesOf(tutorial, song.id).length > 0)).toHaveLength(withCues);
	});

	it("keeps the grid and cues the deck saves", () => {
		const tutorial = createFakeBackend("tutorial", "grid");
		const [song] = songsOf(tutorial);
		const trackId = song?.id;
		tutorial.run("set_beat_grid", { trackId, gridBpm: 120, firstBeat: 0, barOffset: 0 });
		tutorial.run("edit_track_cues", {
			trackId,
			edits: [{ kind: "pad", pad: 0, cue: { start: 12, name: "", color: "" } }],
		});
		expect(songsOf(tutorial)[0]?.edited.grid).toBe(true);
		expect(cuesOf(tutorial, Number(trackId))).toEqual([expect.objectContaining({ slot: 0 })]);
		const analysis = tutorial.run("track_analysis", { trackId }).result as { firstBeat: number };
		expect(analysis.firstBeat).toBe(0);
	});
});

describe("the destinations", () => {
	interface Destination {
		id: number;
		role: string | null;
		syncedTracks: number;
	}
	const destinationsOf = (fake: FakeBackend) =>
		fake.run("list_sync_targets", {}).result as Destination[];
	const scanned = (fake: FakeBackend) =>
		(fake.run("sync_scans", {}).result as { scans: { targetId: number }[] }).scans.map(
			(scan) => scan.targetId,
		);

	it("a Backup's files are read only once asked for", () => {
		const fake = createFakeBackend("full");
		expect(scanned(fake)).toEqual([NAS_TARGET_ID]);
		expect(fake.run("sync_scan", { targetId: R2_TARGET_ID }).result).toBeNull();
		fake.run("sync_rescan", { targetIds: [R2_TARGET_ID] });
		expect(scanned(fake)).toEqual([NAS_TARGET_ID, R2_TARGET_ID]);
	});

	it("a Backup's run leaves the Remote Library's own work as it was", () => {
		const fake = createFakeBackend("full");
		const planned = () =>
			(fake.run("sync_scan", { targetId: NAS_TARGET_ID }).result as { plan: { actions: unknown } })
				.plan.actions;
		const before = planned();
		const work = fake.backupWork(R2_TARGET_ID);
		expect(work?.files.length).toBeGreaterThan(0);
		for (const index of work?.files.keys() ?? []) {
			work?.finishFile(index);
		}
		expect(planned()).toEqual(before);
	});

	it("leaving the library forgets its destination and keeps the Backup", () => {
		const fake = createFakeBackend("full");
		fake.run("libsync_leave", { choice: "keepCopy", streamed: "download" });
		expect(destinationsOf(fake).map((destination) => destination.id)).toEqual([R2_TARGET_ID]);
		expect(fake.run("libsync_home", {}).result).toEqual({ kind: "none" });
	});

	it("a phone, which streams every song, has no Backup", () => {
		const phone = createFakeBackend("full", "home", "iphone");
		expect(destinationsOf(phone).map((destination) => destination.role)).toEqual(["remoteLibrary"]);
		expect(phone.run("backup_views", {}).result).toEqual([]);
	});
});

describe("the tutorial's share it chapter", () => {
	interface Home {
		kind: string;
		targetId?: number;
	}
	interface Song {
		path: string;
	}
	interface Removed {
		audioFp: string;
	}
	const homeOf = (tutorial: FakeBackend) => tutorial.run("libsync_home", {}).result as Home;
	const songsOf = (tutorial: FakeBackend) => tutorial.run("list_tracks", {}).result as Song[];
	const removedOf = (tutorial: FakeBackend) =>
		tutorial.run("list_removed_songs", {}).result as Removed[];
	const folders = (tutorial: FakeBackend) =>
		(tutorial.run("drive_list", {}).result as { name: string }[]).map((folder) => folder.name);

	it.each<[ChapterId, string, string[]]>([
		["home", "none", ["Backups", "Music"]],
		["backUp", "none", ["Backups", "Music"]],
		["share", "none", ["Music"]],
		["export", "target", []],
	])("%s: in a library: %s, folders the server still offers: %j", (start, kind, offered) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(homeOf(tutorial).kind).toBe(kind);
		expect(folders(tutorial)).toEqual(offered);
	});

	it("starts a library in a folder that would take every song", () => {
		const tutorial = createFakeBackend("tutorial", "share");
		const songs = songsOf(tutorial).length;
		const target = { tailnet: "tail1234.ts.net", machine: "studio-nas", path: ["Music"] };
		const id = tutorial.run("add_sync_target", { target }).result as number;
		expect(tutorial.run("libsync_inspect", { targetId: id }).result).toBeNull();
		tutorial.run("sync_rescan", { targetIds: [id] });
		const read = tutorial.run("sync_scan", { targetId: id }).result as {
			plan: { actions: { kind: string }[] };
		};
		expect(read.plan.actions.filter((action) => action.kind === "upload")).toHaveLength(songs);
		tutorial.run("libsync_join", { targetId: id, choice: "start" });
		expect(homeOf(tutorial)).toMatchObject({ kind: "target", targetId: id, name: "Music" });
	});

	it("keeps a deleted song for Restore for everyone, which brings it back", () => {
		const tutorial = createFakeBackend("tutorial", "export");
		const songs = songsOf(tutorial);
		const gone = songs[0]?.path ?? "";
		tutorial.run("fs_trash", { paths: [gone] });
		expect(songsOf(tutorial)).toHaveLength(songs.length - 1);
		const removed = removedOf(tutorial);
		expect(removed).toHaveLength(1);
		tutorial.run("restore_removed_songs", { audioFps: removed.map((song) => song.audioFp) });
		expect(songsOf(tutorial)).toHaveLength(songs.length);
		expect(removedOf(tutorial)).toEqual([]);
	});
});

describe("the tutorial's back it up chapter", () => {
	interface Synced {
		syncedCount: number;
	}
	interface Listed {
		id: number;
	}
	const songsOf = (tutorial: FakeBackend) => tutorial.run("list_tracks", {}).result as Synced[];
	const destinationsOf = (tutorial: FakeBackend) =>
		tutorial.run("list_sync_targets", {}).result as Listed[];
	const runsOf = (tutorial: FakeBackend) => tutorial.run("sync_history", {}).result as Listed[];
	const A_FOLDER = { tailnet: "tail1234.ts.net", machine: "studio-nas", path: ["Music"] };

	it.each<[ChapterId, number, number, boolean]>([
		["home", 0, 0, false],
		["grid", 0, 0, false],
		["perform", 0, 0, false],
		["backUp", 0, 0, false],
		["share", 1, 1, true],
		["export", 2, 1, true],
	])("%s: %s destinations, %s synced runs, songs sent %s", (start, destinations, runs, sent) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(destinationsOf(tutorial)).toHaveLength(destinations);
		expect(runsOf(tutorial)).toHaveLength(runs);
		const songs = songsOf(tutorial);
		expect(songs.length > 0 && songs.every((song) => song.syncedCount > 0)).toBe(sent);
	});

	it("asks what a new destination is for, then backs up to it as a run", () => {
		const tutorial = createFakeBackend("tutorial", "backUp");
		const songs = songsOf(tutorial).length;
		const id = tutorial.run("add_sync_target", { target: A_FOLDER }).result as number;
		expect(destinationsOf(tutorial)).toEqual([expect.objectContaining({ id, role: null })]);
		expect(tutorial.backupWork(id)).toBeNull();
		tutorial.run("choose_backup", { targetId: id });
		expect(destinationsOf(tutorial)).toEqual([expect.objectContaining({ id, role: "backup" })]);
		const work = tutorial.backupWork(id);
		expect(work?.files).toHaveLength(songs);
		for (const index of work?.files.keys() ?? []) {
			work?.finishFile(index);
		}
		expect(work?.finish()).toMatchObject({ uploaded: songs, outcome: { kind: "upToDate" } });
		expect(runsOf(tutorial)).toHaveLength(1);
		expect(songsOf(tutorial).every((song) => song.syncedCount > 0)).toBe(true);
		expect(tutorial.backupWork(id)?.files).toEqual([]);
	});

	it.each<[ChapterId, string[]]>([
		["cleanUp", []],
		["organise", ["song_tags"]],
		["analyse", ["song_tags", "tag", "track_tag", "playlist", "playlist_track", "smart_playlist"]],
		[
			"backUp",
			["song_tags", "tag", "track_tag", "playlist", "playlist_track", "smart_playlist", "analysis"],
		],
	])("%s: once the library is shared, History lists these kinds of edit", (start, kinds) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(tutorial.run("edit_history", { query: { limit: 200 } }).result).toEqual([]);
		const id = tutorial.run("add_sync_target", { target: A_FOLDER }).result;
		tutorial.run("libsync_join", { targetId: id, choice: "start" });
		const entries = tutorial.run("edit_history", { query: { limit: 200 } }).result as {
			kind: string;
		}[];
		expect([...new Set(entries.map((entry) => entry.kind))].sort()).toEqual([...kinds].sort());
	});
});

describe("the tutorial's export chapter", () => {
	interface Drive {
		mount: string;
		hasLibrary: boolean;
		freeBytes: number;
	}
	const FIRST_SET_ONLY = {
		playlists: [1],
		tags: [],
		tagOnly: [],
		smart: [],
		computed: [],
		usbMode: "add",
		usbOutputs: {
			rekordbox: true,
			serato: false,
			virtualDj: false,
			gemini: false,
			playlistFolders: false,
			rekordboxFormats: { deviceLibrary: true, oneLibrary: true },
		},
		usbFolderFileNames: [{ tag: "fileName" }],
	};
	const drivesOf = (tutorial: FakeBackend) => tutorial.run("usb_drives", {}).result as Drive[];
	const exportedOf = (tutorial: FakeBackend) =>
		tutorial.run("usb_export_selection", { driveId: "usb-7C2A-11F0" }).result;

	it.each<[ChapterId, number]>([
		["home", 0],
		["import", 0],
		["backUp", 1],
		["export", 1],
	])("%s: %s drive plugged in, nothing exported to it", (start, drives) => {
		const tutorial = createFakeBackend("tutorial", start);
		expect(drivesOf(tutorial)).toHaveLength(drives);
		expect(exportedOf(tutorial)).toBeNull();
	});

	it("has exported nothing to a rekordbox file, whatever chapter it starts at", () => {
		const tutorial = createFakeBackend("tutorial", "export");
		expect(tutorial.run("activity_history", { source: "rekordbox" }).result).toEqual([]);
	});

	it("lists only the chosen playlists, as new", () => {
		const tutorial = createFakeBackend("tutorial", "export");
		const diff = tutorial.run("usb_export_preview", {
			mount: USB_MOUNT,
			selection: FIRST_SET_ONLY,
		}).result as UsbDiff;
		expect(diff.playlists).toMatchObject([
			{ name: "First set", change: "added", songs: [{ fate: "copied" }] },
		]);
		expect(diff.copySongs).toBe(1);
		expect(diff.delete).toEqual([]);
	});

	it("puts the chosen playlists on the stick, records it, and loses the stick when ejected", () => {
		const tutorial = createFakeBackend("tutorial", "export");
		const [before] = drivesOf(tutorial);
		expect(before?.hasLibrary).toBe(false);
		const run = tutorial.usbExportRun({ mount: USB_MOUNT, selection: FIRST_SET_ONLY });
		expect(run?.songs).toHaveLength(1);
		expect(exportedOf(tutorial)).toBeNull();
		expect(run?.finish()).toMatchObject({ copied: 1, playlists: 1, rekordbox: true });
		expect(exportedOf(tutorial)).toEqual(FIRST_SET_ONLY);
		const [after] = drivesOf(tutorial);
		expect(after?.hasLibrary).toBe(true);
		expect(after?.freeBytes).toBeLessThan(before?.freeBytes ?? 0);
		tutorial.run("usb_eject", { mount: USB_MOUNT });
		expect(drivesOf(tutorial)).toEqual([]);
	});
});

describe("the USB scenarios", () => {
	const previewOf = (name: Scenario) => {
		const app = createFakeBackend(name);
		const [drive] = app.run("usb_drives", {}).result as UsbDrive[];
		const saved = app.run("usb_export_selection", { driveId: drive?.id }).result as ExportSelection;
		const diff = app.run("usb_export_preview", { mount: USB_MOUNT, selection: saved })
			.result as UsbDiff;
		return { diff, freeBytes: drive?.freeBytes ?? 0 };
	};

	it("usb-first: an empty drive nothing was exported to", () => {
		const app = createFakeBackend("usb-first");
		expect(app.run("usb_drives", {}).result).toMatchObject([{ hasLibrary: false }]);
		expect(app.run("usb_export_selection", { driveId: "usb-7C2A-11F0" }).result).toBeNull();
	});

	it("moves a smart playlist the drive has outside its folders into them, once", () => {
		const app = createFakeBackend("full");
		const drive = { mount: USB_MOUNT, selection: DEFAULT_SELECTION };
		const changeOf = () =>
			(app.run("usb_export_preview", drive).result as UsbDiff).playlists.find(
				({ origin }) => origin.kind === "smart" && origin.id === 10,
			)?.change;
		const onDrive = () => app.run("usb_library", { mount: USB_MOUNT }).result as UsbLibrary;
		const placesOf = ({ playlists }: UsbLibrary) =>
			playlists
				.filter((p) => p.name === "Disco + Vocal")
				.map((p) => ({ id: p.id, in: playlists.find((f) => f.id === p.parentId)?.name }));
		const [had] = placesOf(onDrive());
		expect(changeOf()).toBe("moved");
		app.run("export_to_usb", drive);
		expect(placesOf(onDrive())).toEqual([{ id: had?.id, in: "Rooftop" }]);
		expect(changeOf()).toBe("unchanged");
	});

	it("usb-changes: exporting again removes playlists and deletes songs", () => {
		const { diff } = previewOf("usb-changes");
		expect(diff.delete.length).toBeGreaterThan(0);
		expect(new Set(diff.playlists.map((p) => p.change))).toEqual(
			new Set(["added", "updated", "moved", "unchanged", "removed"]),
		);
	});

	it("usb-tight: one more playlist does not fit", () => {
		const { diff, freeBytes: free } = previewOf("usb-tight");
		expect(diff.neededBytes).toBeLessThan(free);
		expect(free).toBeLessThan(100_000_000);
	});

	it("usb-gemini: some chosen songs do not play on Gemini's players", () => {
		expect(previewOf("usb-gemini").diff.geminiUnplayable).toBeGreaterThan(0);
	});
});

describe("performance mode", () => {
	beforeEach(() => {
		backend = createFakeBackend("full");
	});

	const songWhere = async (fileState: "here" | "streamed") =>
		(await api.listTracks()).find((track) => track.fileState === fileState);

	it("puts a song kept here on a deck, stopped at its cue point", async () => {
		const song = await songWhere("here");
		await api.performLoad("two", song?.id ?? 0);
		const state = await api.performStart(api.AUTOMATIC_OUTPUT);
		expect(state.tracks).toEqual([null, song?.id]);
		expect(state.decks[1]).toMatchObject({ loaded: true, playing: false });
	});

	it.each<[name: string, trackId: () => Promise<number>, sentence: string]>([
		[
			"a streamed song",
			async () => (await songWhere("streamed"))?.id ?? 0,
			"This song is not on this device. Keep it here to play it",
		],
		["a song gone from the library", async () => 999_999, "This song is no longer in the library"],
	])("refuses %s with a sentence", async (_name, trackId, sentence) => {
		await expect(api.performLoad("one", await trackId())).rejects.toThrow(sentence);
	});

	it("takes the page's controls and refuses one of another shape", async () => {
		await api.performControl({ kind: "effectToggle" });
		expect((await api.performStart(api.AUTOMATIC_OUTPUT)).effect.on).toBe(true);
		await expect(
			api.performControl({ kind: "play", deck: "three" } as unknown as Control),
		).rejects.toThrow();
	});

	it("lists the outputs and moves the decks to the one chosen", async () => {
		backend = createFakeBackend("perform-set");
		const speakers = { kind: "named", name: "MacBook Pro Speakers" } as const;
		expect((await api.performStart(api.AUTOMATIC_OUTPUT)).output?.name).toBe("DDJ-400");
		expect((await api.performOutputs()).map((output) => output.name)).toEqual([
			"DDJ-400",
			"MacBook Pro Speakers",
		]);
		const moved = await api.performSetOutput(speakers);
		expect(moved.output).toEqual({
			name: "MacBook Pro Speakers",
			headphones: false,
			unplugged: null,
		});
		expect(moved.decks.map((deck) => deck.playing)).toEqual([true, true]);
	});

	it.each<[scenario: Scenario, controller: string | null, playing: boolean]>([
		["full", null, false],
		["perform-set", "DDJ-400", true],
	])("%s opens with controller %s and decks playing: %s", async (scenario, controller, playing) => {
		backend = createFakeBackend(scenario);
		const state = await api.performStart(api.AUTOMATIC_OUTPUT);
		expect(state.controller).toBe(controller);
		expect(state.decks.map((deck) => deck.playing)).toEqual([playing, playing]);
	});
});
