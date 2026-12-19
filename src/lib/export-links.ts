import type { SyncTarget } from "#/lib/api.ts";
import { addSearchSchema, remoteSearchSchema, targetParamsSchema } from "#/lib/place-routes.ts";
import type { DestinationService } from "#/lib/places.ts";
import type { SyncDirection } from "#/lib/sync-choices.ts";
import { type TargetPage, targetPage } from "#/lib/target-page.ts";

/** Where an address from before the Remote Library and Backups had their own pages leads now. */
export type ExportRedirect =
	| TargetPage
	| { to: "/remote"; search: { review: SyncDirection } }
	| { to: "/backups" }
	| { to: "/backups/add"; search: { service?: DestinationService; restore?: boolean } }
	| { to: "/usb"; search: { mount?: string } }
	| { to: "/rekordbox" };

type KnownTarget = Pick<SyncTarget, "id" | "role">;
type OldSearch = { mode?: unknown; mount?: unknown };

/** `/remote`, opened on the direction the old address asked for, if it did. */
function remote({ mode }: OldSearch): ExportRedirect {
	const { review } = remoteSearchSchema.parse({ review: mode });
	return review === undefined ? { to: "/remote" } : { to: "/remote", search: { review } };
}

/** The old list of every folder: the Remote Library, unless there are only Backups. */
function overview(targets: readonly KnownTarget[]): ExportRedirect {
	const shares = targets.some((t) => t.role === "remoteLibrary");
	return targets.length > 0 && !shares ? { to: "/backups" } : { to: "/remote" };
}

function addPage(search: OldSearch): ExportRedirect {
	const { service, restore } = addSearchSchema.parse(search);
	return {
		to: "/backups/add",
		search: { ...(service && { service }), ...(restore && { restore }) },
	};
}

function usbPage({ mount }: OldSearch): ExportRedirect {
	return { to: "/usb", search: typeof mount === "string" && mount !== "" ? { mount } : {} };
}

/** One folder's old page; one that is gone leads to the list it would be in. */
function folderPage(
	id: string,
	search: OldSearch,
	targets: readonly KnownTarget[],
): ExportRedirect {
	const params = targetParamsSchema.safeParse({ targetId: id });
	const target = targets.find((t) => params.success && t.id === params.data.targetId);
	if (target === undefined) {
		return { to: "/backups" };
	}
	return target.role === "remoteLibrary" ? remote(search) : targetPage(target);
}

/**
 * Maps an old `/export/…` address, `rest` being what came after `/export`, to the page that took
 * its place. A folder's page depends on what the folder is for, so `targets` is needed.
 */
export function exportRedirect(
	rest: string,
	search: OldSearch,
	targets: readonly KnownTarget[],
): ExportRedirect {
	const page = rest.split("/").find((part) => part !== "") ?? "";
	switch (page) {
		case "":
			return overview(targets);
		case "sync":
			return remote(search);
		case "add":
			return addPage(search);
		case "usb":
			return usbPage(search);
		case "rekordbox":
			return { to: "/rekordbox" };
		default:
			return folderPage(page, search, targets);
	}
}
