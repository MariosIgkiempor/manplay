/** The tabs at the foot of the app on a phone. */
export type PhoneTab = "library" | "playlists" | "tags" | "sync" | "more";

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

/** The tab a page is under. */
export function phoneTabOf(path: string): PhoneTab {
	if (path === "/") {
		return "library";
	}
	const found = TAB_OF_PAGE.find(({ starts }) => path === starts || path.startsWith(`${starts}/`));
	return found?.tab ?? "more";
}
