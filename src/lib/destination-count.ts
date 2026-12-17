import { useSyncTargets } from "#/lib/queries.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";

/** How many destinations the Export page lists; undefined until all of them are read. */
export function useDestinationCount(): number | undefined {
	const targets = useSyncTargets().data;
	const drives = useUsbDrives().data;
	const rekordbox = useRekordbox().status.data;
	if (targets === undefined || drives === undefined || rekordbox === undefined) {
		return undefined;
	}
	return targets.length + drives.length + (rekordbox.path ? 1 : 0);
}
