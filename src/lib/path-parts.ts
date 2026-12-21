/**
 * A file's path in the three parts a list draws apart: its folders (up to and with the last `/`
 * or `\`), its name, and its extension (with its dot). A name that starts with its only dot, such
 * as `.DS_Store`, has no extension.
 */
export function pathParts(path: string): { folders: string; name: string; ext: string } {
	const cut = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\")) + 1;
	const dot = path.lastIndexOf(".");
	const hasExt = dot > cut;
	return {
		folders: path.slice(0, cut),
		name: path.slice(cut, hasExt ? dot : undefined),
		ext: hasExt ? path.slice(dot) : "",
	};
}
