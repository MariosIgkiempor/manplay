import { useQuery } from "@tanstack/react-query";
import { type UsbLibraryFormat, usbDrives, usbLibrary } from "#/lib/api.ts";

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
