import { z } from "zod";
import { DESTINATION_SERVICES } from "#/lib/places.ts";

/** `/import/$folderId`: the import folder's database id. */
export const folderParamsSchema = z.object({
	folderId: z.coerce.number().int().positive().brand<"ImportFolderId">(),
});

/** `/backups/$targetId`: the Backup's database id. */
export const targetParamsSchema = z.object({ targetId: z.coerce.number().int().positive() });

/** The direction a sync review starts ticked in. */
const syncModeSchema = z.enum(["both", "pull", "push"]);

export const REMOTE_TABS = ["sync", "members", "history", "settings"] as const;
export type RemoteTab = (typeof REMOTE_TABS)[number];

/**
 * `/remote?tab=…&review=…`: the tab shown, and the review of every change opened in a direction.
 * Without `review` the Sync tab starts with what needs the user.
 */
export const remoteSearchSchema = z.object({
	tab: z.enum(REMOTE_TABS).optional().catch(undefined),
	review: syncModeSchema.optional().catch(undefined),
});

export const SHARE_INTENTS = ["start", "join"] as const;
/** What someone setting up a Remote Library came to do. */
export type ShareIntent = (typeof SHARE_INTENTS)[number];

/** `/remote/add?intent=…&service=…`: what to do, then where the library is kept. */
export const remoteAddSearchSchema = z.object({
	intent: z.enum(SHARE_INTENTS).catch("start"),
	service: z.enum(DESTINATION_SERVICES).optional().catch(undefined),
});

/**
 * `/usb?mount=…`: the mount point is a path ("/Volumes/CDJ", "E:\"), so it travels as a search
 * value rather than a path segment. Without one, every drive plugged in, or the drive picked on a
 * phone.
 */
export const usbSearchSchema = z.object({ mount: z.string().min(1).optional() });

/** `/backups/add?service=…`: without one, the step that picks it. An unknown service falls back. */
export const addSearchSchema = z.object({
	service: z.enum(DESTINATION_SERVICES).optional().catch(undefined),
	/** The folder holds a Backup to restore from, not one to copy to. */
	restore: z.boolean().optional().catch(undefined),
});
