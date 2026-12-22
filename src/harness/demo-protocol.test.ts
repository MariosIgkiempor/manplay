import { describe, expect, it } from "vitest";
import {
	type DemoReport,
	type DemoRequest,
	demoReportSchema,
	demoRequestSchema,
} from "./demo-protocol.ts";

describe("what the page asks of a frame", () => {
	it.each<DemoRequest>([
		{ type: "dubpl8-demo:follow", href: "/" },
		{ type: "dubpl8-demo:follow", href: "/playlists/2?tab=songs" },
		{ type: "dubpl8-demo:follow", href: "/tags/Genre%2FHouse" },
		{ type: "dubpl8-demo:start-chapter", chapter: "perform" },
		{ type: "dubpl8-demo:start-chapter", chapter: "listen" },
		{ type: "dubpl8-demo:chapter-beside", chapter: "organise" },
		{ type: "dubpl8-demo:chapter-beside", chapter: null },
	])("takes $type $href$chapter", (request) => {
		expect(demoRequestSchema.parse(request)).toEqual(request);
	});

	it.each<[string, unknown]>([
		["nothing", undefined],
		["text", "dubpl8-demo:follow"],
		["another program's message", { type: "webpackOk" }],
		["a report", { type: "dubpl8-demo:ready", device: "computer" }],
		["no address", { type: "dubpl8-demo:follow" }],
		["an address that is not a page", { type: "dubpl8-demo:follow", href: "playlists" }],
		["another site", { type: "dubpl8-demo:follow", href: "https://example.com/" }],
		["another site without its scheme", { type: "dubpl8-demo:follow", href: "//example.com/" }],
		["a script", { type: "dubpl8-demo:follow", href: "javascript:alert(1)" }],
		["an unknown chapter", { type: "dubpl8-demo:start-chapter", chapter: "encore" }],
		["no chapter to start", { type: "dubpl8-demo:start-chapter", chapter: null }],
		["an unknown chapter beside", { type: "dubpl8-demo:chapter-beside", chapter: "encore" }],
		["a chapter beside left out", { type: "dubpl8-demo:chapter-beside" }],
	])("refuses %s", (_name, message) => {
		expect(demoRequestSchema.safeParse(message).success).toBe(false);
	});
});

describe("what a frame reports to the page", () => {
	it.each<DemoReport>([
		{ type: "dubpl8-demo:ready", device: "computer" },
		{ type: "dubpl8-demo:route", device: "iphone", href: "/sync" },
		{ type: "dubpl8-demo:title", device: "computer", title: "Getting started" },
		{ type: "dubpl8-demo:title", device: "computer", title: null },
		{ type: "dubpl8-demo:chapter", device: "computer", chapter: "perform" },
		{ type: "dubpl8-demo:chapter", device: "computer", chapter: null },
		{ type: "dubpl8-demo:chapter", device: "iphone", chapter: "listen" },
		{
			type: "dubpl8-demo:bars",
			device: "iphone",
			top: "rgb(0, 0, 0)",
			bottom: "rgb(1, 1, 1)",
			text: "rgb(255, 255, 255)",
		},
	])("takes $type", (report) => {
		expect(demoReportSchema.parse(report)).toEqual(report);
	});

	it.each<[string, unknown]>([
		["an unknown device", { type: "dubpl8-demo:ready", device: "watch" }],
		["no device", { type: "dubpl8-demo:route", href: "/" }],
		["an empty title", { type: "dubpl8-demo:title", device: "computer", title: "" }],
		["bars without a colour", { type: "dubpl8-demo:bars", device: "iphone", top: "", bottom: "" }],
	])("refuses %s", (_name, message) => {
		expect(demoReportSchema.safeParse(message).success).toBe(false);
	});
});
