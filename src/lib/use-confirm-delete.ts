import { askConfirm, confirmTrash, removeForEveryoneQuestion } from "#/lib/confirm.ts";
import { baseName, isInside } from "#/lib/fs-path.ts";
import { useLibraryHome, useTracks } from "#/lib/queries.ts";

/**
 * Asks before files or folders of the library folder are deleted. Songs of a library with a Remote
 * Library leave every device, so that is what the question says; `lastCopies` is how many songs
 * have no other copy here, for a caller that knows.
 */
export function useConfirmDelete(): (
	paths: readonly string[],
	lastCopies?: number,
) => Promise<boolean> {
	const home = useLibraryHome().data;
	const tracks = useTracks().data;
	return (paths, lastCopies) => {
		const names = paths.map(baseName);
		const songs =
			lastCopies ??
			(tracks ?? []).filter((track) =>
				paths.some((path) => track.path === path || isInside(track.path, path)),
			).length;
		return home?.kind === "target" && songs > 0
			? askConfirm(removeForEveryoneQuestion(names, songs, home.name ?? "the shared library"))
			: confirmTrash(names);
	};
}
