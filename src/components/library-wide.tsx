import { Users } from "lucide-react";
import type { ReactNode } from "react";
import { useLibraryWide } from "#/lib/library-wide.ts";

/** "For everyone in <library>", under a setting that is the shared library's. */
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
	if (library === null) {
		return children;
	}
	return (
		<span className="flex flex-col gap-0.5">
			<span>{children}</span>
			<ForEveryone library={library} />
		</span>
	);
}
