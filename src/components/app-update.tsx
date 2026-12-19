import { Download, RefreshCw } from "lucide-react";
import { ErrorLine } from "#/components/page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { BeatLoader } from "#/components/vinyl/states.tsx";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useAppVersion, useInstallUpdate, useUpdateCheck } from "#/lib/updater.ts";
import { cn } from "#/lib/utils.ts";

/** App version plus update check / install, backed by GitHub releases. */
export function AppUpdate() {
	const version = useAppVersion();
	const update = useUpdateCheck();
	const install = useInstallUpdate();
	const available = update.data;

	let status = "Up to date";
	if (install.isPending) {
		status = "Installing…";
	} else if (update.isFetching) {
		status = "Checking for updates…";
	} else if (update.isError) {
		status = `Could not check for updates: ${String(update.error)}`;
	} else if (available) {
		status = `Version ${available.version} is available`;
	}

	return (
		<Group title="About">
			<FieldRow
				label={<span className="tabular-nums">dubpl8 {version.data ?? ""}</span>}
				description={status}
				align="center"
			>
				{available ? (
					<Button size="sm" onClick={() => install.mutate()} disabled={install.isPending}>
						<Download />
						Install and restart
					</Button>
				) : (
					<Button
						variant="outline"
						size="sm"
						onClick={() => update.refetch()}
						disabled={update.isFetching}
					>
						{update.isFetching ? <BeatLoader /> : <RefreshCw />}
						Check for updates
					</Button>
				)}
			</FieldRow>
			{install.isError && (
				<div className={cn(PAGE_SIDES, "py-3")}>
					<ErrorLine>{String(install.error)}</ErrorLine>
				</div>
			)}
		</Group>
	);
}

/** The app's version, where the app does not update itself. */
export function AppVersion() {
	const version = useAppVersion();
	return (
		<Group title="About">
			<FieldRow
				label={<span className="tabular-nums">dubpl8 {version.data ?? ""}</span>}
				description="Updates come through TestFlight"
				align="center"
			>
				{null}
			</FieldRow>
		</Group>
	);
}
