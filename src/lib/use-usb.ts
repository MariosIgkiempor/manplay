import { useQuery } from "@tanstack/react-query";
import {
	type UsbDrive,
	type UsbLibraryFormat,
	usbDrives,
	usbExportPreview,
	usbExportSelection,
	usbLibrary,
} from "#/lib/api.ts";

/** Plugged-in drives, re-checked every few seconds so plugging one in shows up on its own. */
export function useUsbDrives() {
	return useQuery({ queryKey: ["usb-drives"], queryFn: usbDrives, refetchInterval: 3000 });
}

/** A drive's main list of songs, or the library in `format`. */
export function useUsbLibrary(mount: string | null, format?: UsbLibraryFormat) {
	return useQuery({
		queryKey: ["usb-library", mount, format ?? "main"],
		queryFn: () => usbLibrary(mount ?? "", format),
		enabled: mount !== null,
	});
}

/** The query key of what the next export would change on a drive (`useUsbNextExport`). */
export const usbNextExportKey = (mount: string) => ["usb-next-export", mount] as const;

/** The export to a drive while it runs, for the status bar; its `meta.drive` names the drive. */
export const USB_EXPORT_KEY = ["usb-export"] as const;

/**
 * What exporting the drive's last choice again would change on it, worked out without writing.
 * Null before its first export, when there is no choice to repeat.
 */
export function useUsbNextExport(drive: UsbDrive) {
	return useQuery({
		queryKey: usbNextExportKey(drive.mount),
		queryFn: async () => {
			const saved = await usbExportSelection(drive.id);
			return saved && usbExportPreview(drive.mount, saved);
		},
		enabled: drive.writable,
		refetchOnWindowFocus: false,
	});
}
