import { describe, expect, it } from "vitest";
import { describeError } from "#/lib/errors.ts";

const KEYCHAIN_DECLINED = "keychain: Platform secure storage failure: User canceled the operation.";

describe("describeError", () => {
	it.each([
		{
			name: "declined keychain prompt",
			raw: KEYCHAIN_DECLINED,
			title: "Keychain access was declined",
		},
		{
			name: "a folder out of reach names the cause",
			raw: `out of reach: ${KEYCHAIN_DECLINED}`,
			title: "The folder is out of reach",
		},
		{
			name: "the same from a saved run of an older version",
			raw: `destination unreachable: ${KEYCHAIN_DECLINED}`,
			title: "The folder is out of reach",
		},
		{
			name: "malformed saved login",
			raw: "keychain: malformed R2 credentials",
			title: "The saved login is unreadable",
		},
		{
			name: "other keychain failure",
			raw: "keychain: item not found",
			title: "Could not read the keychain",
		},
		{
			name: "no connection",
			raw: "http: error sending request for url (http://100.100.100.100:8080/a)",
			title: "Could not reach the folder",
		},
		{ name: "unknown message is kept", raw: "disk is full", title: "disk is full" },
		{ name: "Error prefix is dropped", raw: "Error: disk is full", title: "disk is full" },
	])("$name", ({ raw, title }) => {
		expect(describeError(raw).title).toBe(title);
	});

	it("explains a folder out of reach by its cause", () => {
		expect(describeError(`out of reach: ${KEYCHAIN_DECLINED}`).detail).toContain("choose Allow");
	});

	it("falls back to the raw cause when the cause has no rule", () => {
		expect(describeError("out of reach: timed out").detail).toBe("timed out");
	});
});
