import type { FieldMerge, Resolution, Side } from "#/lib/api.ts";
import type { Detail } from "#/lib/moments.ts";
import { normalizeKey } from "#/lib/musical-key.ts";
import { splitNames } from "#/lib/names.ts";
import { isMulti, labelOf, type TagChange } from "#/lib/tag-preview.ts";
import type { ValueChange } from "#/lib/value-change.ts";

/** A tag's value; `null` and blank text both mean the tag is empty. */
export type TagValue = string | null;

const isEmpty = (value: TagValue): value is null | "" => value === null || value.trim() === "";

/** File tags whose values are figures or dates, to line up digit by digit. */
const FIGURE_TAGS: ReadonlySet<string> = new Set(["bpm", "year"]);

const blankAsNull = (value: TagValue) => (isEmpty(value) ? null : value.trim());

/** A changed key; two spellings of one key are drawn as text, since their chips would look alike. */
function keyChange(was: string | null, now: string | null): ValueChange {
	const respelled = was !== null && now !== null && normalizeKey(was) === normalizeKey(now);
	return { type: respelled ? "figure" : "key", was, now };
}

/** How a file's tag changes, or null when it does not. */
export function tagValueChange(field: string, from: TagValue, to: TagValue): ValueChange | null {
	const was = blankAsNull(from);
	const now = blankAsNull(to);
	if (was === now) {
		return null;
	}
	if (isMulti(field)) {
		return { type: "names", was: splitNames(was ?? ""), now: splitNames(now ?? "") };
	}
	if (field === "key") {
		return keyChange(was, now);
	}
	return { type: FIGURE_TAGS.has(field) ? "figure" : "text", was, now };
}

const isDetail = (detail: Detail | null): detail is Detail => detail !== null;

function tagDetail(field: string, from: TagValue, to: TagValue): Detail | null {
	const change = tagValueChange(field, from, to);
	return change && { kind: "value", field: labelOf(field), change };
}

/** The file tags that really change, in the order given. */
export function tagDetails(changes: readonly TagChange[]): Detail[] {
	return changes.map(({ field, from, to }) => tagDetail(field, from, to)).filter(isDetail);
}

/** The side a merge keeps for a field: the side that wins, or null while the user must choose. */
export function mergedSide(field: FieldMerge, choice: Resolution | undefined): Side | null {
	return field.side ?? choice?.fields[field.field] ?? null;
}

/**
 * What a merge does to each settled field, measured from the last synced value: the merged file
 * goes to both sides. Fields still waiting for a choice are left out.
 */
export function mergeDetails(
	fields: readonly FieldMerge[],
	choice: Resolution | undefined,
): Detail[] {
	return fields
		.map((field) => {
			const side = mergedSide(field, choice);
			return side === null
				? null
				: tagDetail(field.field, field.base, side === "mine" ? field.mine : field.theirs);
		})
		.filter(isDetail);
}
