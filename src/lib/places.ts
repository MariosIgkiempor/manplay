import { useNavigate } from "@tanstack/react-router";
import type { Brand } from "#/components/brand-icon.tsx";
import { targetShortName } from "#/lib/api.ts";
import { folderBrand, folderName } from "#/lib/import-folders.ts";
import { useSyncTargets } from "#/lib/queries.ts";
import { useImportFolders } from "#/lib/use-import.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";

/** The services a Remote Library or a Backup can be kept on. */
export const DESTINATION_SERVICES = ["tailscale", "r2"] as const;
export type DestinationService = (typeof DESTINATION_SERVICES)[number];

/** One import source, Backup or piece of DJ gear, as its page and the pickers name it. */
export type PlaceKey =
	| `target:${number}`
	| "rekordbox"
	| `usb:${string}`
	| `import:${number}`
	| "add";

/** The sidebar's groups of places: Backups and Import under Sync, and DJ gear. */
export type PlaceSection = "import" | "backups" | "gear";

export interface PlaceOption {
	key: PlaceKey;
	label: string;
	brand: Brand;
	go: () => void;
}

/** Every Backup, and every folder nobody chose the use of yet, in sidebar order. */
export function useBackupPlaces(): PlaceOption[] {
	const navigate = useNavigate();
	const backups = (useSyncTargets().data ?? []).filter((t) => t.role !== "remoteLibrary");
	return backups.map(
		(t): PlaceOption => ({
			key: `target:${t.id}`,
			label: targetShortName(t),
			brand: t.service.kind === "r2" ? "cloudflare" : "tailscale",
			go: () => void navigate({ to: "/backups/$targetId", params: { targetId: t.id } }),
		}),
	);
}

/**
 * Every piece of DJ gear, in sidebar order: the drives plugged in now, then the rekordbox file,
 * which is listed before it is set up so it can be set up from there.
 */
export function useGearPlaces(): PlaceOption[] {
	const navigate = useNavigate();
	const drives = useUsbDrives().data ?? [];
	return [
		...drives.map(
			(d): PlaceOption => ({
				key: `usb:${d.mount}`,
				label: d.name,
				brand: "usb",
				go: () => void navigate({ to: "/usb", search: { mount: d.mount } }),
			}),
		),
		{
			key: "rekordbox",
			label: "rekordbox XML",
			brand: "rekordbox",
			go: () => void navigate({ to: "/rekordbox" }),
		},
	];
}

/** Every import folder, in sidebar order. */
export function useImportPlaces(): PlaceOption[] {
	const navigate = useNavigate();
	const folders = useImportFolders().data ?? [];
	return folders.map(
		(f): PlaceOption => ({
			key: `import:${f.id}`,
			label: folderName(f.path),
			brand: folderBrand(f.path),
			go: () => void navigate({ to: "/import/$folderId", params: { folderId: f.id } }),
		}),
	);
}
