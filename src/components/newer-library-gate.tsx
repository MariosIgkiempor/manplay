import { Download, RefreshCw, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { Launching } from "#/components/phone/launch-mark.tsx";
import { Button } from "#/components/ui/button.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { useNewerLibrary } from "#/lib/queries.ts";
import { useInstallUpdate, useUpdateCheck } from "#/lib/updater.ts";

/**
 * The app, or, when a newer dubpl8 set up the library, only a notice to update: this version
 * would take songs that version streams as removed, so the backend left the library closed.
 */
export function NewerLibraryGate({ children }: { children: ReactNode }) {
	const newer = useNewerLibrary();
	if (newer.isPending) {
		return <Launching />;
	}
	// A failed check must not keep the app shut; the backend refuses the library on its own.
	if (!newer.data) {
		return children;
	}
	return (
		<main className="flex flex-1 items-center justify-center p-8">
			<EmptyState
				icon={<TriangleAlert className="text-destructive" />}
				title="This library needs a newer dubpl8"
				className="max-w-md"
				action={<UpdateButton />}
			>
				A newer dubpl8 set up this library. Update to open it. Nothing was changed.
			</EmptyState>
		</main>
	);
}

function UpdateButton() {
	const update = useUpdateCheck();
	const install = useInstallUpdate();
	if (update.data) {
		return (
			<div className="flex flex-col items-center gap-2">
				<Button onClick={() => install.mutate()} disabled={install.isPending}>
					<Download />
					{install.isPending ? "Installing…" : `Install ${update.data.version} and restart`}
				</Button>
				{install.isError && <ErrorLine>{String(install.error)}</ErrorLine>}
			</div>
		);
	}
	return (
		<Button variant="outline" onClick={() => update.refetch()} disabled={update.isFetching}>
			{update.isFetching ? <BeatLoader /> : <RefreshCw />}
			{update.isFetching ? "Checking for updates…" : "Check for updates"}
		</Button>
	);
}
