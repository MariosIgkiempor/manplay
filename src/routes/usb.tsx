import { createFileRoute } from "@tanstack/react-router";
import { UsbDrivePage, UsbDrivesPage } from "#/components/usb-drives.tsx";
import { usbSearchSchema } from "#/lib/place-routes.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/usb")({
	validateSearch: (raw) => usbSearchSchema.parse(raw),
	component: UsbRoute,
});

function UsbRoute() {
	const { mount, playlist, format, tab = "contents", list } = Route.useSearch();
	const phone = usePhoneLayout();
	if (mount === undefined) {
		return <UsbDrivesPage />;
	}
	if (phone && list !== undefined) {
		return <UsbDrivePage key={list} mount={mount} page={{ kind: "export", list }} />;
	}
	return phone && playlist !== undefined ? (
		<UsbDrivePage key={playlist} mount={mount} page={{ kind: "songs", playlist, format }} />
	) : (
		<UsbDrivePage key={mount} mount={mount} page={{ kind: "drive", tab }} />
	);
}
