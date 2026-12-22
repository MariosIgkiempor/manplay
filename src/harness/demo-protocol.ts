import { z } from "zod";
import { CHAPTER_IDS } from "#/lib/tutorial.ts";

/**
 * What the website's page and the demo's two frames (`demo-frames.ts`) say to each other, with
 * `postMessage`: a frame reports, the page asks. The page passes each device's `route` on to the
 * other as `follow` and its `chapter` as `chapter-beside`, and draws a window or a phone around
 * each frame from the rest.
 */

const deviceSchema = z.enum(["computer", "iphone"]);

/** A page's address in the app, with its search: `/playlists/2?tab=…`, never another site's. */
const hrefSchema = z.string().regex(/^\/(?![/\\])/);

/** A colour as the browser computes it. */
const colourSchema = z.string().min(1);

export const demoReportSchema = z.discriminatedUnion("type", [
	/** The frame has started (again): it hears what the page asks from now on. */
	z.object({ type: z.literal("dubpl8-demo:ready"), device: deviceSchema }),
	/** The visitor went to another page in this frame. */
	z.object({ type: z.literal("dubpl8-demo:route"), device: deviceSchema, href: hrefSchema }),
	/** The heading of the page on show. */
	z.object({
		type: z.literal("dubpl8-demo:title"),
		device: deviceSchema,
		title: z.string().min(1).nullable(),
	}),
	/** The tutorial's chapter going on, said as it is pressed; null outside the tutorial. */
	z.object({
		type: z.literal("dubpl8-demo:chapter"),
		device: deviceSchema,
		chapter: z.enum(CHAPTER_IDS).nullable(),
	}),
	/** The colours at the app's top and foot, for the phone's own bars around it. */
	z.object({
		type: z.literal("dubpl8-demo:bars"),
		device: deviceSchema,
		top: colourSchema,
		bottom: colourSchema,
		text: colourSchema,
	}),
]);

export type DemoReport = z.infer<typeof demoReportSchema>;

export const demoRequestSchema = z.discriminatedUnion("type", [
	/** The visitor went to this page on the other device. */
	z.object({ type: z.literal("dubpl8-demo:follow"), href: hrefSchema }),
	z.object({ type: z.literal("dubpl8-demo:start-chapter"), chapter: z.enum(CHAPTER_IDS) }),
	/** The chapter going on on the other device: told as it changes, and to a frame that starts. */
	z.object({
		type: z.literal("dubpl8-demo:chapter-beside"),
		chapter: z.enum(CHAPTER_IDS).nullable(),
	}),
]);

export type DemoRequest = z.infer<typeof demoRequestSchema>;
