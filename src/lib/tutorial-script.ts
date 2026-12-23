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
export const TOUR_END = "Your library is ready.";

export const COMPUTER_STEPS: readonly TourStep[] = [
	{
		id: "home.choose",
		chapter: "home",
		target: "library-choose",
		text: "Choose the folder for your music.",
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
		text: "Add your Downloads folder.",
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
		text: "Select them all.",
		advance: PRESS,
	},
	{
		id: "import.run",
		chapter: "import",
		target: "import-run",
		text: "Import them.",
		advance: made((facts) => facts.songs > 0),
	},
	{
		id: "cleanUp.open",
		chapter: "cleanUp",
		target: "song-title",
		text: "Open a song with messy metadata.",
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
		text: "Press the missing cover.",
		advance: PRESS,
	},
	{
		id: "cleanUp.download",
		chapter: "cleanUp",
		target: "cover-download",
		text: "Find one online.",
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
		text: "Review first.",
		advance: PRESS,
	},
	{
		id: "cleanUp.trash",
		chapter: "cleanUp",
		target: "duplicate-trash",
		text: "Move it to the Trash.",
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
		text: "Start a tag.",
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
		text: "Start a playlist.",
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
		text: "Start a smart playlist.",
		advance: PRESS,
	},
	{
		id: "organise.smartTag",
		chapter: "organise",
		target: "smart-suggestion",
		text: "Choose your tag. Songs with it join automatically.",
		advance: made((facts) => facts.smartPlaylistsWithRules > 0),
	},
	{
		id: "group.icon",
		chapter: "group",
		target: "tag-icon",
		text: "Give House an icon.",
		route: { to: "/tags/$", params: { _splat: "Genre/House" } },
		advance: PRESS,
	},
	{
		id: "group.emoji",
		chapter: "group",
		target: "tag-emoji",
		text: "Choose one. It stands for the tag everywhere.",
		advance: made((facts) => facts.tagsWithIcon > 0),
	},
	{
		id: "group.by",
		chapter: "group",
		target: "group-by-add",
		text: "Make a folder with a playlist for every genre.",
		advance: PRESS,
	},
	{
		id: "group.byTag",
		chapter: "group",
		target: "group-by-tag",
		text: "Choose Genre.",
		advance: PRESS,
	},
	{
		id: "group.byCreate",
		chapter: "group",
		target: "group-by-create",
		text: "Create it. New tags get a playlist too.",
		advance: made((facts) => facts.groupByFolders > 0),
	},
	{
		id: "group.byOpen",
		chapter: "group",
		target: "smart-group",
		text: "Open a tag with subtags.",
		advance: onPage(isWorkedOutPlaylist),
	},
	{
		id: "group.playlist",
		chapter: "group",
		target: "smart-row",
		text: "Open a playlist with two tags.",
		advance: onPage(isOwnSmartPlaylist),
	},
	{
		id: "group.name",
		chapter: "group",
		target: "smart-name",
		text: "Press its name.",
		advance: PRESS,
	},
	{
		id: "group.template",
		chapter: "group",
		target: "name-template",
		text: "Choose this template.",
		advance: made((facts) => facts.smartPlaylistsFromTemplate > 0),
	},
	{
		id: "quickTag.search",
		chapter: "quickTag",
		target: "page-search",
		text: "Search for songs without a tag.",
		route: { to: "/" },
		advance: PRESS,
	},
	{
		id: "quickTag.untagged",
		chapter: "quickTag",
		target: "search-untagged",
		text: "Choose No tags.",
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
		text: "Paint with it.",
		advance: PRESS,
	},
	{
		id: "quickTag.paint",
		chapter: "quickTag",
		target: "song-row",
		text: "Drag down a few songs. One undo takes it all back.",
		advance: made((facts, atStart) => Math.abs(facts.songTags - atStart.songTags) >= 2),
	},
	{
		id: "quickTag.stopPaint",
		chapter: "quickTag",
		target: "paint-stop",
		text: "Press Stop, or esc.",
		advance: device(({ painting }) => !painting),
	},
	{
		id: "quickTag.listenMenu",
		chapter: "quickTag",
		target: "song-row",
		text: "Right-click a song you have not tagged.",
		advance: RIGHT_PRESS,
	},
	{
		id: "quickTag.listen",
		chapter: "quickTag",
		target: "tag-listen-item",
		text: "Tag while listening.",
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
		text: "Press it while the song plays. N goes to the next.",
		advance: made((facts, atStart) => facts.songTags !== atStart.songTags),
	},
	{
		id: "quickTag.done",
		chapter: "quickTag",
		target: "tagging-done",
		text: "Press Done when you have heard enough.",
		advance: PRESS,
	},
	{
		id: "analyse.start",
		chapter: "analyse",
		target: "analyze-new",
		text: "Analyze the new songs.",
		route: { to: "/settings", search: { section: "analysis" } },
		advance: PRESS,
	},
	{
		id: "analyse.watch",
		chapter: "analyse",
		target: "analysis-pill",
		text: "It runs in the background.",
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
		text: "Open the grid editor.",
		advance: PRESS,
	},
	{
		id: "grid.metronome",
		chapter: "grid",
		target: "deck-metronome",
		text: "Turn on the metronome and play.",
		advance: PRESS,
	},
	{
		id: "grid.setOne",
		chapter: "grid",
		target: "deck-set-one",
		text: "If it is late, press Set 1 on a kick.",
		advance: made((facts) => facts.songsWithEditedGrid > 0),
	},
	{
		id: "grid.cue",
		chapter: "grid",
		target: "deck-pad-a",
		text: "Set hot cue A on the drop.",
		advance: made((facts) => facts.songsWithCues > 0),
	},
	{
		id: "perform.mode",
		chapter: "perform",
		target: "mode-perform",
		text: "Switch to Perform.",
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
		text: "Put the next one on deck 2.",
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
		text: "Sync takes the tempo and beat from deck 1.",
		advance: device(({ mix }) => mix.two.synced),
	},
	{
		id: "perform.crossfade",
		chapter: "perform",
		target: "crossfader",
		text: "Slide all the way to 2.",
		advance: device(({ mix }) => mix.acrossToTwo),
	},
	{
		id: "backUp.add",
		chapter: "backUp",
		target: "backup-add",
		text: "Add a Backup.",
		route: { to: "/backups" },
		advance: PRESS,
	},
	{
		id: "backUp.kind",
		chapter: "backUp",
		target: "service-tailscale",
		text: "Choose Tailscale, your own server.",
		advance: PRESS,
	},
	{
		id: "backUp.machine",
		chapter: "backUp",
		target: "tailscale-machine",
		text: "Choose the machine.",
		advance: PRESS,
	},
	{
		id: "backUp.folder",
		chapter: "backUp",
		target: "tailscale-folder",
		text: "Choose the folder.",
		advance: PRESS,
	},
	{
		id: "backUp.addFolder",
		chapter: "backUp",
		target: "tailscale-add",
		text: "Add it. A Backup never changes your library.",
		advance: PRESS,
	},
	{
		id: "backUp.copied",
		chapter: "backUp",
		target: "backup-state",
		text: "It backs up automatically.",
		advance: made((facts) => facts.finishedSyncRuns > 0),
	},
	{
		id: "share.start",
		chapter: "share",
		target: "remote-start",
		text: "Start a library for every device.",
		route: { to: "/remote" },
		advance: PRESS,
	},
	{
		id: "share.kind",
		chapter: "share",
		target: "service-tailscale",
		text: "Choose Tailscale again.",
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
		text: "Choose a folder of its own.",
		advance: PRESS,
	},
	{
		id: "share.addFolder",
		chapter: "share",
		target: "tailscale-add",
		text: "Nothing is written yet.",
		advance: PRESS,
	},
	{
		id: "share.begin",
		chapter: "share",
		target: "library-start",
		text: "Start the library. Your songs upload automatically.",
		advance: made((facts) => facts.inRemoteLibrary),
	},
	{
		id: "share.pick",
		chapter: "share",
		target: "file-row",
		text: "Choose a folder of songs to delete.",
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
		text: "Confirm. They leave every device.",
		advance: made((facts, atStart) => facts.songs < atStart.songs),
	},
	{
		id: "share.deleted",
		chapter: "share",
		target: "deleted-link",
		text: "Open Recently deleted. Songs are kept for 30 days.",
		advance: onPage((path) => path === "/deleted"),
	},
	{
		id: "share.restore",
		chapter: "share",
		target: "restore-everyone",
		text: "Restore them on every device.",
		advance: made((facts, atStart) => facts.songs > atStart.songs),
	},
	{
		id: "share.history",
		chapter: "share",
		target: "history-link",
		text: "Open History. It keeps every edit.",
		advance: onPage((path) => path === "/history"),
	},
	{
		id: "export.drive",
		chapter: "export",
		target: "usb-drive",
		text: "Open the USB drive.",
		advance: PRESS,
	},
	{
		id: "export.open",
		chapter: "export",
		target: "usb-export",
		text: "Open Export.",
		advance: PRESS,
	},
	{
		id: "export.pick",
		chapter: "export",
		target: "usb-playlist",
		text: "Choose a playlist.",
		advance: PRESS,
	},
	{
		id: "export.players",
		chapter: "export",
		target: "usb-format",
		text: "Choose the formats your players read.",
		advance: PRESS,
	},
	{
		id: "export.run",
		chapter: "export",
		target: "usb-run",
		text: "Check the changes, then press Export.",
		advance: made((facts) => facts.usbDrivesExported > 0),
	},
	{
		id: "export.eject",
		chapter: "export",
		target: "usb-eject",
		text: "Eject before you unplug it.",
		advance: made((facts) => facts.usbDrives === 0),
	},
];
