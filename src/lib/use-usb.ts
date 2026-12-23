import { type QueryClient, skipToken, useQuery } from "@tanstack/react-query";
import {
	type UsbDrive,
	type UsbLibraryFormat,
	usbDrives,
	usbExportPreview,
	usbExportSelection,
	usbLibrary,
} from "#/lib/api.ts";
import { useTagOrder } from "#/lib/use-library-tags.ts";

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

/** The query keys of what an export would change on a drive, for any choice and the last one. */
const PREVIEW_KEYS = ["usb-export-preview", "usb-next-export"] as const;

/** What any choice would change on any drive. */
export const USB_PREVIEWS = ["usb-export-preview"] as const;

export const usbPreviewKey = (mount: string) => [...USB_PREVIEWS, mount] as const;
const usbNextExportKey = (mount: string) => ["usb-next-export", mount] as const;

/** Every read of what is on the drives, which a change to one of them outdates. */
const DRIVE_KEYS = ["usb-library", "usb-formats", "usb-drives", "usb-backups", ...PREVIEW_KEYS];

/** Reads the drives again after one was written to. */
export async function refreshDrives(queryClient: QueryClient) {
	for (const key of DRIVE_KEYS) {
		await queryClient.invalidateQueries({ queryKey: [key] });
	}
}

/**
 * What exporting the drive's last choice again would change on it, worked out without writing.
 * Null before its first export, when there is no choice to repeat.
 */
export function useUsbNextExport(drive: UsbDrive) {
	const tagOrder = useTagOrder();
	return useQuery({
		queryKey: [...usbNextExportKey(drive.mount), tagOrder],
		queryFn:
			tagOrder === null
				? skipToken
				: async () => {
						const saved = await usbExportSelection(drive.id);
						return saved && usbExportPreview(drive.mount, saved, tagOrder);
					},
		// Another order of the tags changes little: the last answer for this drive stays meanwhile.
		placeholderData: (last, of) => (of?.queryKey[1] === drive.mount ? last : undefined),
		enabled: drive.writable,
		refetchOnWindowFocus: false,
	});
}
