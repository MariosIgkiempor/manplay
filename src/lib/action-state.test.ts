import { describe, expect, it } from "vitest";
import { type ActionEvent, type ActionState, IDLE, nextActionState } from "#/lib/action-state.ts";

const quiet: ActionState<string> = { phase: "pending", shown: false };
const shown: ActionState<string> = { phase: "pending", shown: true };
const done: ActionState<string> = { phase: "done" };
const failed: ActionState<string> = { phase: "failed", error: "disk full" };

const start: ActionEvent<string> = { type: "start" };
const showPending: ActionEvent<string> = { type: "show-pending" };
const succeed: ActionEvent<string> = { type: "succeed" };
const fail: ActionEvent<string> = { type: "fail", error: "no network" };
const reset: ActionEvent<string> = { type: "reset" };

describe("nextActionState", () => {
	it.each<[string, ActionState<string>, ActionEvent<string>, ActionState<string>]>([
		["idle starts", IDLE, start, quiet],
		["a quiet pending shows once it runs long", quiet, showPending, shown],
		["a quiet pending succeeds", quiet, succeed, done],
		["a shown pending succeeds", shown, succeed, done],
		["a quiet pending fails", quiet, fail, { phase: "failed", error: "no network" }],
		["a shown pending fails", shown, fail, { phase: "failed", error: "no network" }],
		["a failure is retried", failed, start, quiet],
		["a failure is dismissed", failed, reset, IDLE],
		["a done action starts again", done, start, quiet],
		["a done action is put back", done, reset, IDLE],
	])("%s", (_, state, event, next) => {
		expect(nextActionState(state, event)).toEqual(next);
	});

	it.each<[string, ActionState<string>, ActionEvent<string>]>([
		["a second start while quiet", quiet, start],
		["a second start while shown", shown, start],
		["showing twice", shown, showPending],
		["showing when idle", IDLE, showPending],
		["showing once done", done, showPending],
		["showing once failed", failed, showPending],
		["a result when idle", IDLE, succeed],
		["a failure when idle", IDLE, fail],
		["a late result once failed", failed, succeed],
		["a late failure once done", done, fail],
		["a reset while running", quiet, reset],
		["a reset when idle", IDLE, reset],
	])("ignores %s", (_, state, event) => {
		expect(nextActionState(state, event)).toBe(state);
	});
});
