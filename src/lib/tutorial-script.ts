import type { NavigateOptions } from "@tanstack/react-router";
import type { MixFacts } from "#/lib/mix-facts.ts";
import type { ChapterId, LibraryFacts } from "#/lib/tutorial.ts";

/**
 * What the tutorial has you do on a computer, step by step, and what a step is on any device: the
 * control it lights up, the line it shows beside it, and what moves it on. An iPhone's steps are in
 * `tutorial-phone-script.ts`. Controls are found by their `data-tour` attribute (`tourTarget`).
 *
 * Adding a step: name its control in `TourTarget`, spread `tourTarget(name)` onto that element,
 * and add the step below. Nothing is timed: the spotlight goes to the control when it shows, and
 * the step ends when its `advance` says so. A target may mark every element of a kind (each
 * song's title): the first one in the page is lit.
 */

/** A control the tutorial can light up. */
export type TourTarget =
	| "library-choose"
	| "picker-place-downloads"
	| "picker-confirm"
	| "import-add-folder"
	| "import-pick-all"
	| "import-run"
	| "song-title"
	| "lookup-start"
	| "lookup-allow"
	| "lookup-use-all"
	| "song-cover"
	| "cover-download"
	| "cover-confirm"
	| "duplicates-notice"
	| "duplicate-keep"
	| "duplicate-review"
	| "duplicate-trash"
	| "duplicate-trash-confirm"
	| "song-row"
	| "song-tag"
	| "song-playlist"
	| "song-playlist-name"
	| "song-keep"
	| "player-open"
	| "player-close"
	| "sync-now"
	| "tag-add"
	| "tag-name"
	| "tag-row"
	| "playlist-add"
	| "playlist-name"
	| "playlist-row"
	| "smart-add"
	| "smart-suggestion"
	| "tag-icon"
	| "tag-emoji"
	| "group-by-add"
	| "group-by-tag"
	| "group-by-create"
	| "smart-group"
	| "smart-row"
	| "smart-name"
	| "name-template"
	| "page-search"
	| "search-untagged"
	| "paint-item"
	| "paint-stop"
	| "tag-listen-item"
	| "tagging-key"
	| "tag-key-option"
	| "key-recorder"
	| "tagging-strip"
	| "tagging-done"
	| "analyze-new"
	| "analysis-pill"
	| "edit-grid-item"
	| "deck-metronome"
	| "deck-set-one"
	| "deck-pad-a"
	| "mode-perform"
	| "load-deck-one"
	| "load-deck-two"
	| "deck-one-play"
	| "deck-two-play"
	| "deck-two-sync"
	| "crossfader"
	| "backup-add"
	| "service-tailscale"
	| "tailscale-machine"
	| "tailscale-folder"
	| "tailscale-add"
	| "backup-state"
	| "history-link"
	| "remote-start"
	| "library-start"
	| "file-row"
	| "file-trash"
	| "remove-confirm"
	| "deleted-link"
	| "restore-everyone"
	| "restore-confirm"
	| "usb-pick"
	| "usb-drive"
	| "usb-export"
	| "usb-playlist"
	| "usb-format"
	| "usb-run"
	| "usb-eject";

/** Marks an element as `target`, for the tutorial's spotlight to find. */
export const tourTarget = (target: TourTarget) => ({ "data-tour": target }) as const;

/**
 * The id of the tag a step calls yours: the one made first, as the chapters after Organise bring
 * tags of their own.
 */
export const yourTagId = (tags: readonly { id: number }[]): number | null =>
	tags.length === 0 ? null : Math.min(...tags.map(({ id }) => id));

export const tourSelector = (target: TourTarget) => `[data-tour="${target}"]`;

/**
 * Marks an area (a deck, a panel) whose controls the tutorial lights, so its card is kept off the
 * whole of it, not only off the lit control. A dialog or popup needs no mark: it counts already.
 */
export const TOUR_KEEP_CLEAR = { "data-tour-keep-clear": "" } as const;

const KEEP_CLEAR_SELECTOR = "[data-tour-keep-clear], [role=dialog], [popover]";

/** The area around `control` the tutorial's card keeps off, if it is in one. */
export function areaToKeepClear(control: Element): Element | null {
	const area = control.closest(KEEP_CLEAR_SELECTOR);
	return area === null || inTutorialOverlay(area) ? null : area;
}

/**
 * Marks what the tutorial draws over the app (the spotlight, its card, the cover while the window
 * goes in or out), which never counts as covering a control.
 */
export const TUTORIAL_OVERLAY = { "data-tutorial-overlay": "" } as const;

export const TUTORIAL_OVERLAY_SELECTOR = "[data-tutorial-overlay]";

/** Whether `element` is part of something the tutorial draws over the app. */
export const inTutorialOverlay = (element: Element) =>
	element.closest(TUTORIAL_OVERLAY_SELECTOR) !== null;

/** What a step can wait for on this device alone: nothing here is in the shared library. */
export interface DeviceState {
	/** Whether a tag is in hand as a brush (paint mode). */
	painting: boolean;
	/** How many tags have a key of their own. */
	tagKeys: number;
	/** Whether songs are being tagged while listening. */
	tagging: boolean;
	/** Performance mode's decks and crossfader. */
	mix: MixFacts;
	playing: boolean;
	/** Whether the phone's full player covers the app. */
	playerOpen: boolean;
}

/**
 * What moves a step on. `made` is what the presses before it were for: once the library stands
 * that way, however it came to (another way in the app, or the same chapter on another device),
 * the presses leading to it are over too (`stepsOver`).
 */
export type StepAdvance =
	/** Its control is pressed. `hold`: a finger rests on a song until its menu opens. */
	| { kind: "press"; gesture: "click" | "contextmenu" | "hold" }
	/** A page opens. */
	| { kind: "page"; opened: (path: string) => boolean }
	/** The library comes to stand some way; `atStart` is how the step found it. */
	| { kind: "made"; made: (facts: LibraryFacts, atStart: LibraryFacts) => boolean }
	/** This device does. */
	| { kind: "device"; reached: (state: DeviceState) => boolean };

export interface TourStep {
	id: string;
	chapter: ChapterId;
	target: TourTarget;
	/** One line: what the control is for. The app's reaction to the press says the rest. */
	text: string;
	/** Opened when the step starts, unless already there: any page, with its params. */
	route?: NavigateOptions;
	/**
	 * For a step that drags: the control the spotlight moves to once the drag has started, the
	 * one to drop on. The dragged card follows the pointer on its own; the ring only goes ahead.
	 */
	whileDragging?: TourTarget;
	advance: StepAdvance;
}

/** Whether `path` is the page of a smart playlist someone made, not of a folder or of one worked out. */
const isOwnSmartPlaylist = (path: string) => /^\/smart\/\d+$/.test(path);

/** Whether `path` is the page of a playlist a "Group by" folder works out. */
const isWorkedOutPlaylist = (path: string) => path.startsWith("/smart/computed/");

/** The step ends once its control is pressed. */
export const PRESS: StepAdvance = { kind: "press", gesture: "click" };

/** The step ends once its control is right-clicked (or control-clicked): a song's menu opens. */
const RIGHT_PRESS: StepAdvance = { kind: "press", gesture: "contextmenu" };

/** The step ends once a finger has held its song and the song's menu is open. */
export const HOLD: StepAdvance = { kind: "press", gesture: "hold" };

/** The step ends once a page is open. */
export const onPage = (opened: (path: string) => boolean): StepAdvance => ({
	kind: "page",
	opened,
});

/** The step ends once the library stands some way. */
export const made = (is: (facts: LibraryFacts, atStart: LibraryFacts) => boolean): StepAdvance => ({
	kind: "made",
	made: is,
});

/** The step ends once this device does. */
export const device = (reached: (state: DeviceState) => boolean): StepAdvance => ({
	kind: "device",
	reached,
});

/** What the card says once every chapter is done. */
export const TOUR_END = "Your library is ready for the booth. Nothing here touched your own music.";

/** What it says when the last chapter is done before some of the others. */
export const TOUR_OTHERS_LEFT = "The chapters you have not done are in the index.";

export const COMPUTER_STEPS: readonly TourStep[] = [
	{
		id: "home.choose",
		chapter: "home",
		target: "library-choose",
		text: "Your library lives in one folder. dubpl8 keeps it tidy.",
		route: { to: "/" },
		advance: PRESS,
	},
	{
		id: "home.confirm",
		chapter: "home",
		target: "picker-confirm",
		text: "Any folder will do. This library is made up.",
		advance: made((facts) => facts.libraryFolderChosen),
	},
	{
		id: "import.add",
		chapter: "import",
		target: "import-add-folder",
		text: "Point dubpl8 at your Downloads. It finds the music.",
		route: { to: "/import" },
		advance: PRESS,
	},
	{
		id: "import.downloads",
		chapter: "import",
		target: "picker-place-downloads",
		text: "Downloads.",
		advance: PRESS,
	},
	{
		id: "import.confirm",
		chapter: "import",
		target: "picker-confirm",
		text: "Add it.",
		advance: PRESS,
	},
	{
		id: "import.pick",
		chapter: "import",
		target: "import-pick-all",
		text: "Zips opened, releases grouped. Pick them all.",
		advance: PRESS,
	},
	{
		id: "import.run",
		chapter: "import",
		target: "import-run",
		text: "Bring them in.",
		advance: made((facts) => facts.songs > 0),
	},
	{
		id: "cleanUp.open",
		chapter: "cleanUp",
		target: "song-title",
		text: "Some tags came in messy. Open one.",
		route: { to: "/" },
		advance: PRESS,
	},
	{
		id: "cleanUp.lookup",
		chapter: "cleanUp",
		target: "lookup-start",
		text: "Look it up online.",
		advance: PRESS,
	},
	{
		id: "cleanUp.allow",
		chapter: "cleanUp",
		target: "lookup-allow",
		text: "Only the title, artist and album are sent. Allow it.",
		advance: PRESS,
	},
	{
		id: "cleanUp.accept",
		chapter: "cleanUp",
		target: "lookup-use-all",
		text: "Found. Keep it.",
		advance: made((facts) => facts.songsWithoutAlbum === 0),
	},
	{
		id: "cleanUp.cover",
		chapter: "cleanUp",
		target: "song-cover",
		text: "No cover on this one. Press it.",
		advance: PRESS,
	},
	{
		id: "cleanUp.download",
		chapter: "cleanUp",
		target: "cover-download",
		text: "Covers come from the web too.",
		advance: PRESS,
	},
	{
		id: "cleanUp.confirm",
		chapter: "cleanUp",
		target: "cover-confirm",
		text: "Use this one.",
		advance: PRESS,
	},
	{
		id: "cleanUp.duplicates",
		chapter: "cleanUp",
		target: "duplicates-notice",
		text: "Same song twice.",
		advance: PRESS,
	},
	{
		id: "cleanUp.keep",
		chapter: "cleanUp",
		target: "duplicate-keep",
		text: "Keep one. The other goes to the Trash.",
		advance: PRESS,
	},
	{
		id: "cleanUp.review",
		chapter: "cleanUp",
		target: "duplicate-review",
		text: "See what will move first.",
		advance: PRESS,
	},
	{
		id: "cleanUp.trash",
		chapter: "cleanUp",
		target: "duplicate-trash",
		text: "Nothing is deleted outright.",
		advance: PRESS,
	},
	{
		id: "cleanUp.sure",
		chapter: "cleanUp",
		target: "duplicate-trash-confirm",
		text: "Say yes.",
		advance: made((facts) => facts.duplicateCopies === 0),
	},
	{
		id: "organise.tag",
		chapter: "organise",
		target: "tag-add",
		text: "Tags are how you find songs later. Start one.",
		route: { to: "/" },
		advance: PRESS,
	},
	{
		id: "organise.tagName",
		chapter: "organise",
		target: "tag-name",
		text: "Name it, then press Enter.",
		advance: made((facts) => facts.tags > 0),
	},
	{
		id: "organise.tagDrag",
		chapter: "organise",
		target: "song-row",
		whileDragging: "tag-row",
		text: "Drag a song onto the tag.",
		route: { to: "/" },
		advance: made((facts) => facts.tagsWithSongs > 0),
	},
	{
		id: "organise.playlist",
		chapter: "organise",
		target: "playlist-add",
		text: "Playlists hold a set in order.",
		advance: PRESS,
	},
	{
		id: "organise.playlistName",
		chapter: "organise",
		target: "playlist-name",
		text: "Name it, then press Enter.",
		advance: made((facts) => facts.playlists > 0),
	},
	{
		id: "organise.playlistDrag",
		chapter: "organise",
		target: "song-row",
		whileDragging: "playlist-row",
		text: "Drag the song in.",
		route: { to: "/" },
		advance: made((facts) => facts.playlistsWithSongs > 0),
	},
	{
		id: "organise.smart",
		chapter: "organise",
		target: "smart-add",
		text: "Or let a rule fill one.",
		advance: PRESS,
	},
	{
		id: "organise.smartTag",
		chapter: "organise",
		target: "smart-suggestion",
		text: "Pick your tag. Songs with it join by themselves.",
		advance: made((facts) => facts.smartPlaylistsWithRules > 0),
	},
	{
		id: "group.icon",
		chapter: "group",
		target: "tag-icon",
		text: "Say you have tagged the rest by genre. Give House an icon.",
		route: { to: "/tags/$", params: { _splat: "Genre/House" } },
		advance: PRESS,
	},
	{
		id: "group.emoji",
		chapter: "group",
		target: "tag-emoji",
		text: "Pick one. It stands for the tag in the sidebar and on every song.",
		advance: made((facts) => facts.tagsWithIcon > 0),
	},
	{
		id: "group.by",
		chapter: "group",
		target: "group-by-add",
		text: "A playlist for every genre? Let a folder make them.",
		advance: PRESS,
	},
	{
		id: "group.byTag",
		chapter: "group",
		target: "group-by-tag",
		text: "Pick this one. Each tag below it gets a playlist.",
		advance: PRESS,
	},
	{
		id: "group.byCreate",
		chapter: "group",
		target: "group-by-create",
		text: "Create it. Tags you add later get theirs too.",
		advance: made((facts) => facts.groupByFolders > 0),
	},
	{
		id: "group.byOpen",
		chapter: "group",
		target: "smart-group",
		text: "This tag has subtags. Open it: all its songs, those of its subtags too.",
		advance: onPage(isWorkedOutPlaylist),
	},
	{
		id: "group.playlist",
		chapter: "group",
		target: "smart-row",
		text: "Your own playlists stay where they were. This one asks for two tags: open it.",
		advance: onPage(isOwnSmartPlaylist),
	},
	{
		id: "group.name",
		chapter: "group",
		target: "smart-name",
		text: "Its name is made from its tags. Press it.",
		advance: PRESS,
	},
	{
		id: "group.template",
		chapter: "group",
		target: "name-template",
		text: "A template puts the words in your order. Pick this one.",
		advance: made((facts) => facts.smartPlaylistsFromTemplate > 0),
	},
	{
		id: "quickTag.search",
		chapter: "quickTag",
		target: "page-search",
		text: "Which songs still need a tag? Search.",
		route: { to: "/" },
		advance: PRESS,
	},
	{
		id: "quickTag.untagged",
		chapter: "quickTag",
		target: "search-untagged",
		text: "No tags: every song you have not sorted yet.",
		advance: PRESS,
	},
	{
		id: "quickTag.brushMenu",
		chapter: "quickTag",
		target: "tag-row",
		text: "Right-click your tag.",
		advance: RIGHT_PRESS,
	},
	{
		id: "quickTag.brush",
		chapter: "quickTag",
		target: "paint-item",
		text: "Pick it up as a brush.",
		advance: PRESS,
	},
	{
		id: "quickTag.paint",
		chapter: "quickTag",
		target: "song-row",
		text: "Press and drag down a few songs. One undo takes the stroke back.",
		advance: made((facts, atStart) => Math.abs(facts.songTags - atStart.songTags) >= 2),
	},
	{
		id: "quickTag.stopPaint",
		chapter: "quickTag",
		target: "paint-stop",
		text: "Put the brush down: Stop, or esc.",
		advance: device(({ painting }) => !painting),
	},
	{
		id: "quickTag.listenMenu",
		chapter: "quickTag",
		target: "song-row",
		text: "Not sure what a song is? Right-click it.",
		advance: RIGHT_PRESS,
	},
	{
		id: "quickTag.listen",
		chapter: "quickTag",
		target: "tag-listen-item",
		text: "Each song plays from its first cue, or a third in.",
		advance: PRESS,
	},
	{
		id: "quickTag.giveKey",
		chapter: "quickTag",
		target: "tagging-key",
		text: "Give your tag a key.",
		advance: PRESS,
	},
	{
		id: "quickTag.pickTag",
		chapter: "quickTag",
		target: "tag-key-option",
		text: "This one.",
		advance: PRESS,
	},
	{
		id: "quickTag.record",
		chapter: "quickTag",
		target: "key-recorder",
		text: "Press 1.",
		advance: device(({ tagKeys }) => tagKeys > 0),
	},
	{
		id: "quickTag.press",
		chapter: "quickTag",
		target: "tagging-strip",
		text: "Press it while the song plays. N goes to the next one.",
		advance: made((facts, atStart) => facts.songTags !== atStart.songTags),
	},
	{
		id: "quickTag.done",
		chapter: "quickTag",
		target: "tagging-done",
		text: "The key works in any song list too. Press Done when you have heard enough.",
		advance: PRESS,
	},
	{
		id: "analyse.start",
		chapter: "analyse",
		target: "analyze-new",
		text: "BPM, key and the grid, worked out here.",
		route: { to: "/settings", search: { section: "analysis" } },
		advance: PRESS,
	},
	{
		id: "analyse.watch",
		chapter: "analyse",
		target: "analysis-pill",
		text: "It runs in the background. Keep working meanwhile.",
		advance: made((facts) => facts.songs > 0 && facts.analysedSongs === facts.songs),
	},
	{
		id: "grid.menu",
		chapter: "grid",
		target: "song-row",
		text: "Right-click a song for its menu.",
		route: { to: "/" },
		advance: RIGHT_PRESS,
	},
	{
		id: "grid.open",
		chapter: "grid",
		target: "edit-grid-item",
		text: "Check the grid before a gig.",
		advance: PRESS,
	},
	{
		id: "grid.metronome",
		chapter: "grid",
		target: "deck-metronome",
		text: "Clicks on every beat. Play the song to hear them.",
		advance: PRESS,
	},
	{
		id: "grid.setOne",
		chapter: "grid",
		target: "deck-set-one",
		text: "Late? Play, and press Set 1 on a kick: that is beat 1.",
		advance: made((facts) => facts.songsWithEditedGrid > 0),
	},
	{
		id: "grid.cue",
		chapter: "grid",
		target: "deck-pad-a",
		text: "Mark the drop. Pad A jumps back to it.",
		advance: made((facts) => facts.songsWithCues > 0),
	},
	{
		id: "perform.mode",
		chapter: "perform",
		target: "mode-perform",
		text: "Two decks and a mixer, no controller needed. Switch to Perform.",
		route: { to: "/" },
		advance: onPage((path) => path === "/perform"),
	},
	{
		id: "perform.loadOne",
		chapter: "perform",
		target: "load-deck-one",
		text: "Put this one on deck 1.",
		route: { to: "/perform" },
		advance: device(({ mix }) => mix.one.loaded),
	},
	{
		id: "perform.playOne",
		chapter: "perform",
		target: "deck-one-play",
		text: "Play it.",
		advance: device(({ mix }) => mix.one.playing),
	},
	{
		id: "perform.loadTwo",
		chapter: "perform",
		target: "load-deck-two",
		text: "Line up the next one on deck 2.",
		advance: device(({ mix }) => mix.two.loaded),
	},
	{
		id: "perform.playTwo",
		chapter: "perform",
		target: "deck-two-play",
		text: "Play it too.",
		advance: device(({ mix }) => mix.two.playing),
	},
	{
		id: "perform.sync",
		chapter: "perform",
		target: "deck-two-sync",
		text: "Out of step? Sync takes the tempo and the beat from deck 1.",
		advance: device(({ mix }) => mix.two.synced),
	},
	{
		id: "perform.crossfade",
		chapter: "perform",
		target: "crossfader",
		text: "Slide all the way to 2. That is a mix.",
		advance: device(({ mix }) => mix.acrossToTwo),
	},
	{
		id: "backUp.add",
		chapter: "backUp",
		target: "backup-add",
		text: "A copy somewhere safe. Add a Backup.",
		route: { to: "/backups" },
		advance: PRESS,
	},
	{
		id: "backUp.kind",
		chapter: "backUp",
		target: "service-tailscale",
		text: "Your own server, over Tailscale. R2 works too.",
		advance: PRESS,
	},
	{
		id: "backUp.machine",
		chapter: "backUp",
		target: "tailscale-machine",
		text: "Pick the machine that holds the folder.",
		advance: PRESS,
	},
	{
		id: "backUp.folder",
		chapter: "backUp",
		target: "tailscale-folder",
		text: "And the folder on it.",
		advance: PRESS,
	},
	{
		id: "backUp.addFolder",
		chapter: "backUp",
		target: "tailscale-add",
		text: "The first copy starts at once. Nothing there ever changes your library.",
		advance: PRESS,
	},
	{
		id: "backUp.copied",
		chapter: "backUp",
		target: "backup-state",
		text: "It copies on its own from now on. Keep working meanwhile.",
		advance: made((facts) => facts.finishedSyncRuns > 0),
	},
	{
		id: "share.start",
		chapter: "share",
		target: "remote-start",
		text: "One library on every device you own. Start one.",
		route: { to: "/remote" },
		advance: PRESS,
	},
	{
		id: "share.kind",
		chapter: "share",
		target: "service-tailscale",
		text: "The same server will do. A Backup's folder is never shared.",
		advance: PRESS,
	},
	{
		id: "share.machine",
		chapter: "share",
		target: "tailscale-machine",
		text: "The same machine.",
		advance: PRESS,
	},
	{
		id: "share.folder",
		chapter: "share",
		target: "tailscale-folder",
		text: "A folder of its own.",
		advance: PRESS,
	},
	{
		id: "share.addFolder",
		chapter: "share",
		target: "tailscale-add",
		text: "Nothing is written yet. You see what is there first.",
		advance: PRESS,
	},
	{
		id: "share.begin",
		chapter: "share",
		target: "library-start",
		text: "Empty, so a library starts here. Your songs upload on their own.",
		advance: made((facts) => facts.inRemoteLibrary),
	},
	{
		id: "share.pick",
		chapter: "share",
		target: "file-row",
		text: "Now delete something. Pick a folder of songs.",
		route: { to: "/files" },
		advance: PRESS,
	},
	{
		id: "share.trash",
		chapter: "share",
		target: "file-trash",
		text: "To the Trash.",
		advance: PRESS,
	},
	{
		id: "share.sure",
		chapter: "share",
		target: "remove-confirm",
		text: "It leaves every device, so it asks first. Say yes.",
		advance: made((facts, atStart) => facts.songs < atStart.songs),
	},
	{
		id: "share.deleted",
		chapter: "share",
		target: "deleted-link",
		text: "Kept for 30 days. Open Recently deleted.",
		advance: onPage((path) => path === "/deleted"),
	},
	{
		id: "share.restore",
		chapter: "share",
		target: "restore-everyone",
		text: "Back in the library, on every device.",
		advance: made((facts, atStart) => facts.songs > atStart.songs),
	},
	{
		id: "share.history",
		chapter: "share",
		target: "history-link",
		text: "A shared library keeps every edit, with the old value. Open History.",
		advance: onPage((path) => path === "/history"),
	},
	{
		id: "export.drive",
		chapter: "export",
		target: "usb-drive",
		text: "A stick plugged in shows up here. Open it.",
		advance: PRESS,
	},
	{
		id: "export.open",
		chapter: "export",
		target: "usb-export",
		text: "Put playlists on it for the booth's players.",
		advance: PRESS,
	},
	{
		id: "export.pick",
		chapter: "export",
		target: "usb-playlist",
		text: "Tick what goes on the stick.",
		advance: PRESS,
	},
	{
		id: "export.players",
		chapter: "export",
		target: "usb-format",
		text: "rekordbox is on. Serato, VirtualDJ and Gemini are a press away.",
		advance: PRESS,
	},
	{
		id: "export.run",
		chapter: "export",
		target: "usb-run",
		text: "The list says what changes on the stick. Looks right? Export.",
		advance: made((facts) => facts.usbDrivesExported > 0),
	},
	{
		id: "export.eject",
		chapter: "export",
		target: "usb-eject",
		text: "Eject before you pull it out.",
		advance: made((facts) => facts.usbDrives === 0),
	},
];
