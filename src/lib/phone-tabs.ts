/** The tabs at the foot of the app on a phone. */
export type PhoneTab = "library" | "playlists" | "tags" | "sync" | "more";

/** Each tab's own page, which its stack starts with, and its name. */
export const PHONE_TABS = {
	library: { to: "/", label: "Library" },
	playlists: { to: "/playlists", label: "Playlists" },
	tags: { to: "/tags", label: "Tags" },
	sync: { to: "/sync", label: "Sync" },
	more: { to: "/more", label: "More" },
} as const satisfies Record<PhoneTab, { to: string; label: string }>;

const TAB_OF_PAGE: readonly { starts: string; tab: PhoneTab }[] = [
	{ starts: "/playlists", tab: "playlists" },
	{ starts: "/smart", tab: "playlists" },
	{ starts: "/tags", tab: "tags" },
	{ starts: "/sync", tab: "sync" },
	{ starts: "/remote", tab: "sync" },
	{ starts: "/changes", tab: "sync" },
	{ starts: "/history", tab: "sync" },
	{ starts: "/deleted", tab: "sync" },
];

/** The tab a page belongs to when it is the first one opened. */
export function phoneTabOf(path: string): PhoneTab {
	if (path === "/") {
		return "library";
	}
	const found = TAB_OF_PAGE.find(({ starts }) => path === starts || path.startsWith(`${starts}/`));
	return found?.tab ?? "more";
}

/** The tab whose own page this is. */
export function tabWithRoot(path: string): PhoneTab | null {
	const tabs = Object.keys(PHONE_TABS) as PhoneTab[];
	return tabs.find((tab) => PHONE_TABS[tab].to === path) ?? null;
}
