import { describe, expect, it } from "vitest";
import type { LibrarySyncStatus } from "#/lib/api.ts";
import {
	type RemoteFacts,
	remoteState,
	remoteStateText,
	type SendingState,
	sendingState,
} from "#/lib/remote-library.ts";

const SYNCED: LibrarySyncStatus = {
	auto: true,
	last: { at: 1, sent: 0, received: 0, songsGone: 0, error: null },
	hold: null,
};
const PAUSED: LibrarySyncStatus = { ...SYNCED, auto: false };
const FAILED: LibrarySyncStatus = {
	...SYNCED,
	last: { at: 1, sent: 0, received: 0, songsGone: 0, error: "offline" },
};
const NOTHING_WAITS = { removals: 0, heldDeletes: 0, clashes: 0 };
const QUIET: RemoteFacts = {
	run: null,
	status: SYNCED,
	files: { kind: "upToDate" },
	waiting: NOTHING_WAITS,
};

describe("remoteState", () => {
	it.each<{ what: string; facts: Partial<RemoteFacts>; state: ReturnType<typeof remoteState> }>([
		{ what: "nothing to do", facts: {}, state: { kind: "inSync" } },
		{ what: "a library in the library folder", facts: { files: null }, state: { kind: "inSync" } },
		{
			what: "nothing read yet",
			facts: { files: null, status: undefined },
			state: { kind: "reading" },
		},
		{
			what: "a read under way",
			facts: { files: { kind: "scanning" } },
			state: { kind: "reading" },
		},
		{ what: "a read queued", facts: { files: { kind: "waiting" } }, state: { kind: "reading" } },
		{
			what: "changes that go on their own",
			facts: { files: { kind: "onTheirOwn", files: 4 } },
			state: { kind: "onTheirOwn", files: 4 },
		},
		{
			what: "a failed read",
			facts: { files: { kind: "error", message: "no route" } },
			state: { kind: "error", message: "no route" },
		},
		{
			what: "a failed sync of the data",
			facts: { status: FAILED },
			state: { kind: "error", message: "offline" },
		},
		{ what: "a pause", facts: { status: PAUSED }, state: { kind: "paused" } },
		{
			what: "a pause with changes waiting",
			facts: { status: PAUSED, files: { kind: "changes", toPull: 1, toPush: 2 } },
			state: { kind: "paused" },
		},
		{
			what: "files for the user",
			facts: { files: { kind: "needsYou", files: 3 } },
			state: { kind: "needsYou", count: 3 },
		},
		{
			what: "everything that waits, together",
			facts: {
				files: { kind: "needsYou", files: 3 },
				waiting: { removals: 2, heldDeletes: 30, clashes: 1 },
			},
			state: { kind: "needsYou", count: 36 },
		},
		{
			what: "clashes while paused",
			facts: { status: PAUSED, waiting: { ...NOTHING_WAITS, clashes: 1 } },
			state: { kind: "needsYou", count: 1 },
		},
		{
			what: "a run while things wait",
			facts: { run: { done: 1, total: 9 }, files: { kind: "needsYou", files: 3 } },
			state: { kind: "syncing", done: 1, total: 9 },
		},
	])("with $what is $state.kind", ({ facts, state }) => {
		expect(remoteState({ ...QUIET, ...facts })).toEqual(state);
	});
});

describe("remoteStateText", () => {
	it.each([
		{ state: { kind: "syncing", done: 2, total: 5 }, text: "Syncing 2 of 5" },
		{ state: { kind: "syncing", done: 0, total: 0 }, text: "Syncing" },
		{ state: { kind: "needsYou", count: 1 }, text: "1 needs you" },
		{ state: { kind: "needsYou", count: 5 }, text: "5 need you" },
		{ state: { kind: "onTheirOwn", files: 1 }, text: "1 change syncs on its own" },
		{ state: { kind: "paused" }, text: "Paused on this device" },
		{ state: { kind: "inSync" }, text: "In sync" },
	] as const)("says $text", ({ state, text }) => {
		expect(remoteStateText(state)).toBe(text);
	});
});

describe("sendingState", () => {
	it.each<{
		what: string;
		facts: Parameters<typeof sendingState>[0];
		state: SendingState;
	}>([
		{
			what: "nothing to send",
			facts: { syncing: false, unsent: 0, waiting: 0, last: SYNCED.last },
			state: { kind: "sent" },
		},
		{
			what: "no sync yet and nothing to send",
			facts: { syncing: false, unsent: 0, waiting: 0, last: null },
			state: { kind: "sent" },
		},
		{
			what: "nothing to send, but an answer is due",
			facts: { syncing: false, unsent: 0, waiting: 2, last: SYNCED.last },
			state: { kind: "waiting" },
		},
		{
			what: "edits that wait",
			facts: { syncing: false, unsent: 3, waiting: 0, last: SYNCED.last },
			state: { kind: "unsent", changes: 3 },
		},
		{
			what: "a failed sync, before the edits that wait because of it",
			facts: { syncing: false, unsent: 3, waiting: 0, last: FAILED.last },
			state: { kind: "failed", message: "offline" },
		},
		{
			what: "a sync that runs after a failed one",
			facts: { syncing: true, unsent: 3, waiting: 0, last: FAILED.last },
			state: { kind: "syncing" },
		},
	])("$what", ({ facts, state }) => {
		expect(sendingState(facts)).toEqual(state);
	});
});
