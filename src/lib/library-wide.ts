import { useLibraryHome } from "#/lib/queries.ts";

/**
 * The shared library this device is in, by the name its settings are marked with; `null` outside
 * one. Inside one, key notation, re-analysis of hand edits, where new items start and the Remote
 * Library's ignored files are the library's, the same for every member.
 */
export function useLibraryWide(): string | null {
	const home = useLibraryHome().data;
	if (home === undefined || home.kind === "none") {
		return null;
	}
	return home.name ?? "the shared library";
}
