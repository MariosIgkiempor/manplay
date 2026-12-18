import { describe, expect, it } from "vitest";
import type { SyncTarget } from "#/lib/api.ts";
import { holdingSongs, syncedByHand } from "#/lib/destination-role.ts";

type Roled = Pick<SyncTarget, "id" | "role">;

const LIBRARY: Roled = { id: 1, role: "remoteLibrary" };
const BACKUP: Roled = { id: 2, role: "backup" };
const UNDECIDED: Roled = { id: 3, role: null };
const ALL = [LIBRARY, BACKUP, UNDECIDED];

describe("what a destination's role lets run on it", () => {
	it.each([
		["a sync the user starts goes to the Remote Library only", syncedByHand, [LIBRARY]],
		["songs go to the Remote Library and the Backups", holdingSongs, [LIBRARY, BACKUP]],
	])("%s", (_name, pick, want) => {
		expect(pick(ALL)).toEqual(want);
		expect(pick([])).toEqual([]);
	});
});
