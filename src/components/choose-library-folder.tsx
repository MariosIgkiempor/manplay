import { FolderOpen } from "lucide-react";
import type { ReactNode } from "react";
import { ErrorLine } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useDevice, useLibraryRoot, useScan } from "#/lib/queries.ts";

/**
 * For the empty states of pages that stay empty until there is a music folder: chooses it there.
 * Once it is chosen, or on a device that streams its songs and has none, it is `chosen` instead.
 */
export function ChooseLibraryFolder({ chosen = null }: { chosen?: ReactNode }) {
	const root = useLibraryRoot();
	const streamed = useDevice().songs === "streamed";
	const scan = useScan();
	if (root.data !== null || streamed) {
		return chosen;
	}
	return (
		<div className="flex flex-col items-center gap-2">
			<Button disabled={scan.isPending} onClick={() => scan.mutate("pick")}>
				<FolderOpen /> Choose music folder
			</Button>
			{scan.isError && <ErrorLine>{String(scan.error)}</ErrorLine>}
		</div>
	);
}
