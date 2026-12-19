import type { SyncTarget } from "#/lib/api.ts";

/** The page of one folder or bucket, as link options. */
export type TargetPage =
	| { to: "/remote" }
	| { to: "/backups/$targetId"; params: { targetId: number } };

/**
 * Where a folder or bucket has its page: the Remote Library's is `/remote`, as there is only one;
 * a Backup's, or one nobody has chosen the use of yet, is under Backups.
 */
export function targetPage({ id, role }: Pick<SyncTarget, "id" | "role">): TargetPage {
	return role === "remoteLibrary"
		? { to: "/remote" }
		: { to: "/backups/$targetId", params: { targetId: id } };
}
