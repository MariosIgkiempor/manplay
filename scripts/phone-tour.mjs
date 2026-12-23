// Where `tour` goes on the harness's iPhone after the pages every computer has: the phone's own
// pages, and what opens over them (sheets, menus, the player), where most of its controls are. Ids
// and names are those of the fake backend's `full` scenario.

/**
 * A selector is tapped; the others are held (as for a row's menu), typed into, pushed aside, a
 * key is pressed, or the app restarted on another scenario.
 * @typedef {string | { hold: string } | { fill: string, text: string } | { swipe: string, dx: number }
 *   | { key: string } | { scenario: string }} PhoneStep
 */

const press = (name) => `role=button[name="${name}"]`;
const tab = (name) => `role=tab[name="${name}"]`;
/** The first song of the list. */
const SONG = "role=option";
const SONG_MENU = { hold: SONG };
const PLAYER = 'role=button[name^="Open the player"]';
const DRIVE = press("Pick the drive");
const RULE_HOUSE = [press("Filter"), 'role=combobox[name="Tags"]', "role=option[name=/^House/]"];
/** Closes a field's list, then the sheet it is in. */
const ESCAPE = { key: "Escape" };
const typed = (text) => ({ fill: 'role=combobox[name="Search"]', text });

/**
 * A name for its screenshot, the page it starts on, and the steps from there.
 * @type {readonly (readonly [name: string, path: string, ...steps: PhoneStep[]])[]}
 */
export const PHONE_TOUR = [
	["tab-playlists", "/playlists"],
	["tab-tags", "/tags"],
	["tab-sync", "/sync"],
	["tab-more", "/more"],
	["getting-started", "/getting-started"],
	["settings-library", "/settings?section=library"],
	["settings-analysis", "/settings?section=analysis"],
	["settings-lookup", "/settings?section=lookup"],
	["settings-appearance", "/settings?section=appearance"],
	["settings-names", "/settings?section=library", press("Edit")],
	["name-template", "/settings?section=library", press("Edit"), press("Template")],
	["settings-choice", "/settings?section=appearance", press("Tags in song rows")],
	["history", "/history"],
	["history-edits", "/history", press("Show every edit")],
	["history-every-edit", "/history", tab("Every edit")],
	["deleted-songs", "/deleted", press("Show the songs")],
	["remote-cues", "/remote", "role=button[name=/Different cues/]"],
	["remote-combine", "/remote", press("Combine")],
	["remote-leave", "/remote?tab=settings", press("Leave…")],
	["remote-jellyfin", "/remote?tab=settings", press("Choose…")],
	["remote-add", "/remote/add"],
	["search", "/", press("Search this page"), typed("house")],
	["filter", "/", press("Filter")],
	["filter-tags", "/", press("Filter"), 'role=combobox[name="Tags"]'],
	["filter-field", "/", press("Filter"), press("Field")],
	["filter-bpm", "/", press("Filter"), press("Field"), press("BPM")],
	["filter-added", "/", press("Filter"), press("Field"), press("Added")],
	["filter-tag", "/", ...RULE_HOUSE],
	["filter-rules", "/", ...RULE_HOUSE, ESCAPE, press("Rule")],
	["search-chip", "/", ...RULE_HOUSE, ESCAPE, ESCAPE],
	["sort", "/", press("Artist")],
	["library-songs", "/", "role=tab[name=/Songs/]"],
	["library-artists", "/", "role=tab[name=/Artists/]"],
	["album", "/", press("Vacancy")],
	["album-metadata", "/", press("Vacancy"), tab("Metadata")],
	["album-cover", "/", press("Vacancy"), 'role=button[name^="Change the cover"]'],
	["artist", "/", "role=tab[name=/Artists/]", press("Atlas Motel")],
	["song-menu", "/playlists/1", SONG_MENU],
	["song-add-to-playlist", "/playlists/1", SONG_MENU, press("Add to playlist")],
	["song-new-tag", "/playlists/1", SONG_MENU, press("New")],
	["song-metadata", "/playlists/1", SONG_MENU, press("Edit metadata…")],
	["song-grid", "/playlists/1", SONG_MENU, press("Edit grid & cues…")],
	["song-swiped", "/playlists/1", { swipe: SONG, dx: -160 }],
	["songs-chosen", "/playlists/1", press("Select songs"), SONG],
	[
		"songs-chosen-menu",
		"/playlists/1",
		press("Select songs"),
		SONG,
		'role=region[name="Chosen songs"] >> role=button[name^="More for"]',
	],
	["playlist-menu", "/playlists/1", press("More actions")],
	["playlist-rename", "/playlists/1", press("More actions"), press("Rename")],
	["playlist-delete", "/playlists/1", press("More actions"), press("Delete…")],
	["playlist-export-name", "/playlists/1", press("More actions"), press("Export as…")],
	["playlist-add-songs", "/playlists/1", press("More actions"), press("Add songs")],
	["playlist-new", "/playlists", press("New playlist")],
	["playlist-new-name", "/playlists", press("New playlist"), press("Playlist")],
	["smart-new", "/playlists", press("New playlist"), press("Smart playlist")],
	["group-by", "/playlists", press("New playlist"), press("“Group by” folder…")],
	["smart-folder-new", "/playlists", press("New playlist"), press("Smart playlist folder")],
	["smart-folder-menu", "/playlists", { hold: 'role=link[name^="By genre"]' }],
	["smart-folder", "/playlists", 'role=link[name^="By genre"]'],
	["smart-group", "/playlists", 'role=link[name^="By genre"]', 'role=link[name^="House"]'],
	[
		"smart-group-no-subtags",
		"/playlists",
		'role=link[name^="By genre"]',
		'role=link[name^="House"]',
		'role=link[name^="No subtags"]',
	],
	[
		"smart-tag",
		"/playlists",
		press("New playlist"),
		press("“Group by” folder…"),
		{ fill: 'role=combobox[name="Tags"]', text: "Genre" },
		{ key: "Enter" },
		press("Create"),
		'role=link[name^="By Genre"]',
		'role=link[name^="House"]',
		tab("No subtags"),
	],
	["smart-naming", "/smart/2", press("House 120–126")],
	["name-templates", "/smart/2", press("House 120–126"), press("Name templates…")],
	["smart-menu", "/smart/2", press("More actions")],
	["tag-menu", "/tags/Genre/House", press("More actions")],
	["tag-icon", "/tags/Genre/House", press("More actions"), press("Icon…")],
	["tag-new", "/tags", press("New tag")],
	["metadata-value", "/metadata", "role=button[name=/^Atlas Motel 1/]"],
	[
		"metadata-search",
		"/metadata",
		press("Search values"),
		{ fill: 'role=textbox[name="Search values"]', text: "a" },
	],
	["metadata-menu", "/metadata", { hold: 'role=button[name^="More for"]' }],
	["usb-contents", "/usb", DRIVE],
	["usb-choose", "/usb", DRIVE, tab("Export")],
	[
		"usb-tags",
		"/usb",
		DRIVE,
		tab("Export"),
		'role=checkbox[name="Export Genre"]',
		press("Expand Genre"),
	],
	["usb-format", "/usb", DRIVE, tab("Export"), 'role=button[name^="rekordbox libraries"]'],
	["usb-question", "/usb", DRIVE, tab("Export"), press("Export")],
	["usb-settings", "/usb", DRIVE, tab("Settings")],
	["usb-playlist", "/usb", DRIVE, 'role=link[name^="Opening"]'],
	["usb-export-playlist", "/usb", DRIVE, tab("Export"), 'role=link[name^="Friday"]'],
	["player", "/playlists/1", SONG, PLAYER],
	["player-up-next", "/playlists/1", SONG, PLAYER, press("Up next")],
	["player-grid", "/playlists/1", SONG, PLAYER, press("Grid & cues")],
	[
		"player-grid-settings",
		"/playlists/1",
		SONG,
		PLAYER,
		press("Grid & cues"),
		press("Beat grid settings"),
	],
	[
		"player-menu",
		"/playlists/1",
		SONG,
		PLAYER,
		'role=region[name="Player"] >> role=button[name^="More for"]',
	],
	["tagging-strip", "/playlists/1", SONG_MENU, press("Tag while listening")],
	["first-run", "/", { scenario: "empty" }],
	["first-run-service", "/", { scenario: "empty" }, press("Get started")],
	[
		"first-run-tailscale",
		"/",
		{ scenario: "empty" },
		press("Get started"),
		'role=button[name^="Tailscale"]',
	],
];
