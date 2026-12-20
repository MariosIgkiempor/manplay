import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { DeviceNameRow } from "#/components/device-settings.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useDevice, useLibraryHome, useSyncTargets } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { joinedLibrary } from "#/lib/use-remote-library.ts";

/** In Settings: what other devices call this one, and the way to the library it shares. */
export function RemoteLibraryLink() {
	const reads = [useLibraryHome(), useSyncTargets()] as const;
	const { songs } = useDevice();
	const phone = usePhoneLayout();
	return (
		<Group title="Devices">
			<DeviceNameRow />
			<Loaded
				queries={reads}
				what="the Remote Library"
				// Not which of the two it offers before it is known whether there is a library.
				placeholder={<FieldRow label="Remote Library" description="Reading…" />}
			>
				{(home, targets) => {
					const library = joinedLibrary(home, targets);
					return (
						<FieldRow
							label="Remote Library"
							description={
								library
									? `This device is in ${library.name}`
									: "One library on all your devices, in a folder you own"
							}
						>
							<Button
								size="sm"
								variant="outline"
								// A phone has the library's members and settings on a page of their own.
								render={<Link to="/remote" search={library && phone ? { tab: "settings" } : {}} />}
							>
								{library ? "Open" : songs === "folder" ? "Share a library…" : "Join a library…"}{" "}
								<ArrowRight />
							</Button>
						</FieldRow>
					);
				}}
			</Loaded>
		</Group>
	);
}
