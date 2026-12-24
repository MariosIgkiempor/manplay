import { z } from "zod";
import { USB_LIBRARY_FORMATS } from "#/lib/api.ts";
import { KIND_LABELS } from "#/lib/library-history.ts";
import { DESTINATION_SERVICES } from "#/lib/places.ts";

/** `/import/$folderId`: the import folder's database id. */
export const folderParamsSchema = z.object({
	folderId: z.coerce.number().int().positive().brand<"ImportFolderId">(),
});

/** `/backups/$targetId`: the Backup's database id. */
export const targetParamsSchema = z.object({ targetId: z.coerce.number().int().positive() });

/** The direction a sync review starts ticked in. */
const syncModeSchema = z.enum(["both", "pull", "push"]);

export const REMOTE_TABS = ["sync", "members", "settings"] as const;
export type RemoteTab = (typeof REMOTE_TABS)[number];

const HISTORY_VIEWS = ["edits", "changes", "files"] as const;
/** Every edit, what came from other devices, or the song files each sync moved. */
export type HistoryView = (typeof HISTORY_VIEWS)[number];

/** `?view=…&device=…&kind=…`: which history shows, and what narrows the edits. */
export const historySearchSchema = z.object({
	view: z.enum(HISTORY_VIEWS).optional().catch(undefined),
	device: z.string().min(1).optional().catch(undefined),
	kind: z
		.string()
		.refine((kind) => kind in KIND_LABELS)
		.optional()
		.catch(undefined),
});

export type HistorySearch = z.infer<typeof historySearchSchema>;

/**
 * `/remote?tab=…&review=…`: the tab shown, and the review of every change opened in a direction.
 * Without `review` the Sync tab starts with what needs the user.
 */
export const remoteSearchSchema = z.object({
	tab: z.enum(REMOTE_TABS).optional().catch(undefined),
	review: syncModeSchema.optional().catch(undefined),
});

/** `/remote?tab=history&…`: the Remote Library's old History tab, for links from before it went. */
export const oldRemoteHistorySchema = z.object({
	tab: z.literal("history"),
	...historySearchSchema.shape,
});
export type OldRemoteHistory = z.infer<typeof oldRemoteHistorySchema>;

/** Every address `/remote` takes. The router reads it more than once, so the old tab stays in it. */
export const remoteAddressSchema = z.union([oldRemoteHistorySchema, remoteSearchSchema]);

export const SHARE_INTENTS = ["start", "join"] as const;
/** What someone setting up a Remote Library came to do. */
export type ShareIntent = (typeof SHARE_INTENTS)[number];

/** `/remote/add?intent=…&service=…`: what to do, then where the library is kept. */
export const remoteAddSearchSchema = z.object({
	intent: z.enum(SHARE_INTENTS).catch("start"),
	service: z.enum(DESTINATION_SERVICES).optional().catch(undefined),
});

export const USB_TABS = ["contents", "export", "settings"] as const;
export type UsbTab = (typeof USB_TABS)[number];

/**
 * `/usb?mount=…`: the mount point is a path ("/Volumes/CDJ", "E:\"), so it travels as a search
 * value rather than a path segment. Without one, every drive plugged in, or the drive picked on a
 * phone.
 */
export const usbSearchSchema = z.object({
	mount: z.string().min(1).optional(),
	/** On a phone, the songs of one of the drive's playlists, or all of them, as a page. */
	playlist: z
		.union([z.literal("all"), z.number().int()])
		.optional()
		.catch(undefined),
	/** The library on the drive that `playlist` is of; its main one without. */
	format: z.enum(USB_LIBRARY_FORMATS).optional().catch(undefined),
	/** The tab shown; its contents without. */
	tab: z.enum(USB_TABS).optional().catch(undefined),
	/** On a phone, the songs of one row of the Export tab (its `RowKey`), as a page. */
	list: z.string().min(1).optional().catch(undefined),
});

export type UsbSearch = z.infer<typeof usbSearchSchema>;

/** `/backups/add?service=…`: without one, the step that picks it. An unknown service falls back. */
export const addSearchSchema = z.object({
	service: z.enum(DESTINATION_SERVICES).optional().catch(undefined),
	/** The folder holds a Backup to restore from, not one to copy to. */
	restore: z.boolean().optional().catch(undefined),
});
