import { createFileRoute } from "@tanstack/react-router";
import { UsbDrivePage, UsbDrivesPage } from "#/components/usb-drives.tsx";
import { usbSearchSchema } from "#/lib/place-routes.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/usb")({
	validateSearch: (raw) => usbSearchSchema.parse(raw),
	component: UsbRoute,
});

function UsbRoute() {
	const { mount, playlist, format } = Route.useSearch();
	const phone = usePhoneLayout();
	if (mount === undefined) {
		return <UsbDrivesPage />;
	}
	return phone && playlist !== undefined ? (
		<UsbDrivePage key={playlist} mount={mount} songs={{ playlist, format }} />
	) : (
		<UsbDrivePage key={mount} mount={mount} />
	);
}
