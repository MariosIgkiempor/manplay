import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { DeviceNameRow } from "#/components/device-settings.tsx";
import { FieldRow, FrameSection } from "#/components/frame.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useRemoteLibrary } from "#/lib/use-remote-library.ts";

/** In Settings: what other devices call this one, and the way to the library it shares. */
export function RemoteLibraryLink() {
	const library = useRemoteLibrary();
	return (
		<FrameSection title="Devices">
			<DeviceNameRow />
			<FieldRow
				label="Remote Library"
				description={
					library
						? `This device is in ${library.name}`
						: "One library on all your devices, in a folder you own"
				}
			>
				<Button size="sm" variant="outline" render={<Link to="/remote" />}>
					{library ? "Open" : "Share a library…"} <ArrowRight />
				</Button>
			</FieldRow>
		</FrameSection>
	);
}
