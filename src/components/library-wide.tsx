import { Users } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { Group } from "#/components/screen.tsx";
import { useLibraryWide } from "#/lib/library-wide.ts";

/** Inside a group that says it already, a setting needs no mark of its own. */
const SaidAbove = createContext(false);

/** "For everyone in <library>", under a setting or a list that is the shared library's. */
export function ForEveryone({ library }: { library: string }) {
	return (
		<span className="flex items-center gap-1 text-muted-foreground text-xs">
			<Users aria-hidden className="size-3 shrink-0" />
			For everyone in {library}
		</span>
	);
}

/** A setting's name, marked "For everyone in <library>" while this device is in a shared library. */
export function LibraryWideLabel({ children }: { children: ReactNode }) {
	const library = useLibraryWide();
	const said = useContext(SaidAbove);
	if (library === null || said) {
		return children;
	}
	return (
		<span className="flex flex-col gap-0.5">
			<span>{children}</span>
			<ForEveryone library={library} />
		</span>
	);
}

/** A group of the library's settings under one mark, "For everyone in <library>", for them all. */
export function LibraryWideGroup({ library, children }: { library: string; children: ReactNode }) {
	return (
		<Group title={`For everyone in ${library}`}>
			<SaidAbove.Provider value={true}>{children}</SaidAbove.Provider>
		</Group>
	);
}
