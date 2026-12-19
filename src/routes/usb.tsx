import { createFileRoute } from "@tanstack/react-router";
import { UsbDrivePage, UsbDrivesPage } from "#/components/usb-drives.tsx";
import { usbSearchSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/usb")({
	validateSearch: (raw) => usbSearchSchema.parse(raw),
	component: UsbRoute,
});

function UsbRoute() {
	const { mount } = Route.useSearch();
	return mount === undefined ? <UsbDrivesPage /> : <UsbDrivePage key={mount} mount={mount} />;
}
