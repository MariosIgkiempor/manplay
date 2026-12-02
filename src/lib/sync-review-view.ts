import { z } from "zod";

/**
 * How the sync review lays out its files: what each place gets, or as the destination's folders.
 * A view kept by an older build ("albums") reads as the default.
 */
const reviewViewSchema = z.enum(["changes", "folders"]);
export type ReviewView = z.infer<typeof reviewViewSchema>;

export const DEFAULT_REVIEW_VIEW: ReviewView = "changes";

/** The view kept in storage, or the default when nothing valid is kept. */
export function parseReviewView(raw: unknown): ReviewView {
	const parsed = reviewViewSchema.safeParse(raw);
	return parsed.success ? parsed.data : DEFAULT_REVIEW_VIEW;
}
