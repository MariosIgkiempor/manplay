/**
 * What a smart playlist is called: a name made from the tags its rules ask for, one made from a
 * name template, or one given by hand. Mirrors `src-tauri/src/smart_name.rs`, which makes the name
 * that is kept; both run every case in `smart-name-cases.json`. The page uses it to show the name
 * while the rules are being edited, before they are saved.
 */
import type { NamePart, NamePiece, NameTemplate, Naming, SmartRules } from "#/lib/api.ts";
import { isUnknownTag, ruleTagLabel, tagReachIn } from "#/lib/smart-rules.ts";
import { tagWithin } from "#/lib/tag-tree.ts";

/** Between the groups of a name: `instrumental + House`. */
const AND = " + ";
/** Between the tags of an "any of" row: `House or Techno`. */
const OR = " or ";
/** After a tag that leaves out the tags below it. */
const NO_SUBTAGS = " (no subtags)";
/** The name of rules that ask for no tag. */
export const UNTITLED = "New smart playlist";

export const GENERATED: Naming = { kind: "generated", icons: false };

function words(text: string): NamePart {
	return { text };
}

/** A rule tag in a name: its last level, saying so when it leaves out the tags below it. */
function ruleTag(tag: string, tagOnly: boolean): NamePart[] {
	const out: NamePart[] = [{ tag, label: ruleTagLabel(tag) }];
	if (tagOnly) {
		out.push(words(NO_SUBTAGS));
	}
	return out;
}

/** `groups` one after the other, `between` each two. */
function joined(groups: readonly NamePart[][], between: string): NamePart[] {
	return groups.flatMap((group, i) => (i > 0 ? [words(between), ...group] : group));
}

/**
 * What the tag rows say, in their order, of the tags `keep` lets through: each tag of an "all of"
 * row, and one "a or b" for an "any of" row. Rows of tags a song must not have say nothing.
 */
function tagGroups(rules: SmartRules, keep: (tag: string) => boolean): NamePart[][] {
	const groups: NamePart[][] = [];
	for (const row of rules.rows) {
		if (row.kind !== "tags" || row.match === "none") {
			continue;
		}
		const picked = row.tags.filter(keep).map((t) => ruleTag(t, tagReachIn(row, t) === "tagOnly"));
		if (row.match === "all") {
			groups.push(...picked);
		} else if (picked.length > 0) {
			groups.push(joined(picked, OR));
		}
	}
	return groups;
}

/**
 * Rule tags a name leaves out, because what stands around it says them already (the folders a smart
 * playlist is listed in).
 */
export type SaidTags = ReadonlySet<string>;

const NOTHING_SAID: SaidTags = new Set();

/** The name the rules' tag rows give; `null` when they ask for no tag that is not `said`. */
function generated(rules: SmartRules, said: SaidTags): NamePart[] | null {
	const groups = tagGroups(rules, (t) => !said.has(t));
	return groups.length === 0 ? null : joined(groups, AND);
}

/**
 * What fills a slot of `branch`: the rule tags that are the branch or below it and not `said`; empty
 * when there are none.
 */
export function slotParts(rules: SmartRules, branch: string, said: SaidTags): NamePart[] {
	const groups = tagGroups(rules, (t) => !isUnknownTag(t) && tagWithin(t, branch) && !said.has(t));
	return tidy(joined(groups, AND));
}

/**
 * Characters that only stand between the words of a template, and go with a slot left empty:
 * spaces, dashes, `+`, `|`, `/`, `·`, commas and the like. Brackets are words.
 */
const SEPARATOR = /[\s\-–—+|/\\·•,;:&_~›».]/u;

/** Brackets an empty slot takes with it when they are right around it: `([Energy])`. */
const WRAPS: readonly (readonly [string, string])[] = [
	["(", ")"],
	["{", "}"],
];

type Token =
	| { kind: "separator"; text: string }
	| { kind: "words"; text: string }
	| { kind: "filled"; parts: NamePart[] }
	| { kind: "empty" };

function tokensOf(text: string): Token[] {
	const out: Token[] = [];
	for (const c of text) {
		const kind = SEPARATOR.test(c) ? "separator" : "words";
		const last = out.at(-1);
		if (last && last.kind === kind) {
			last.text += c;
		} else {
			out.push({ kind, text: c });
		}
	}
	return out;
}

/** Takes the brackets right around the empty slot at `at` away with it. */
function unwrapEmpty(tokens: Token[], at: number): void {
	const open = tokens[at - 1];
	const close = tokens[at + 1];
	if (open?.kind !== "words" || close?.kind !== "words") {
		return;
	}
	for (const [left, right] of WRAPS) {
		if (open.text.endsWith(left) && close.text.startsWith(right)) {
			open.text = open.text.slice(0, -left.length);
			close.text = close.text.slice(right.length);
			return;
		}
	}
}

/**
 * The tokens left once empty slots are gone: of the separators side by side the longest stays
 * (the first of equals), and separators left at either end go.
 */
function collapsed(tokens: readonly Token[]): Token[] {
	const kept: Token[] = [];
	const present = tokens.filter(
		(t) => t.kind !== "empty" && !(t.kind === "words" && t.text === ""),
	);
	for (const token of present) {
		const held = kept.at(-1);
		if (held?.kind !== "separator" || token.kind !== "separator") {
			kept.push(token);
		} else if ([...token.text].length > [...held.text].length) {
			held.text = token.text;
		}
	}
	if (kept[0]?.kind === "separator") {
		kept.shift();
	}
	if (kept.at(-1)?.kind === "separator") {
		kept.pop();
	}
	return kept;
}

/**
 * The name a template gives: each slot filled with the rule tags that are its tag or below it. An
 * empty slot drops out with the brackets right around it and the separators it leaves collapse
 * (`collapsed`). `null` when no slot is filled.
 */
function templated(template: NameTemplate, rules: SmartRules, said: SaidTags): NamePart[] | null {
	const tokens: Token[] = template.pieces.flatMap((piece): Token[] => {
		if ("text" in piece) {
			return tokensOf(piece.text);
		}
		const fill = slotParts(rules, piece.tag, said);
		return [fill.length === 0 ? { kind: "empty" } : { kind: "filled", parts: fill }];
	});
	if (!tokens.some((t) => t.kind === "filled")) {
		return null;
	}
	tokens.forEach((t, at) => {
		if (t.kind === "empty") {
			unwrapEmpty(tokens, at);
		}
	});
	return collapsed(tokens).flatMap((t): NamePart[] => {
		switch (t.kind) {
			case "filled":
				return t.parts;
			case "empty":
				return [];
			default:
				return [words(t.text)];
		}
	});
}

/** The same parts with words side by side joined into one, and empty words left out. */
function tidy(parts: readonly NamePart[]): NamePart[] {
	const out: NamePart[] = [];
	for (const part of parts) {
		const held = out.at(-1);
		if ("text" in part && part.text === "") {
			continue;
		}
		if ("text" in part && held && "text" in held) {
			out[out.length - 1] = words(held.text + part.text);
			continue;
		}
		out.push(part);
	}
	return out;
}

/**
 * The name `naming` gives a playlist of `rules`, in parts; `null` for a name given by hand. A
 * template that is gone, or that fills nothing, gives the generated name.
 */
export function nameParts(
	rules: SmartRules,
	naming: Naming,
	templates: readonly NameTemplate[],
): NamePart[] | null {
	if (naming.kind === "byHand") {
		return null;
	}
	return namePartsBeside(rules, naming, templates, NOTHING_SAID) ?? [words(UNTITLED)];
}

/**
 * `nameParts` without the tags `said` around the name; `null` for a name given by hand, and when
 * nothing is left to say.
 */
export function namePartsBeside(
	rules: SmartRules,
	naming: Naming,
	templates: readonly NameTemplate[],
	said: SaidTags,
): NamePart[] | null {
	const template =
		naming.kind === "template" ? templates.find((t) => t.id === naming.template) : undefined;
	const parts =
		naming.kind === "byHand"
			? null
			: ((template && templated(template, rules, said)) ?? generated(rules, said));
	return parts && tidy(parts);
}

/** The parts as plain text: each tag by its words. */
export function nameText(parts: readonly NamePart[]): string {
	return parts.map((p) => ("tag" in p ? p.label : p.text)).join("");
}

/** The name `naming` gives as text, or `own` when the name is by hand. */
export function nameOf(
	rules: SmartRules,
	naming: Naming,
	templates: readonly NameTemplate[],
	own: string,
): string {
	const parts = nameParts(rules, naming, templates);
	return parts ? nameText(parts) : own;
}

/** Whether tags show their icons in a name made this way. */
export function namingIcons(naming: Naming): boolean {
	return naming.kind !== "byHand" && naming.icons;
}

/** A template's pieces as its editor shows them: words, and each slot's tag in brackets. */
export function templatePattern(pieces: readonly NamePiece[]): string {
	return pieces.map((p) => ("tag" in p ? `[${p.tag}]` : p.text)).join("");
}

/** A pattern read into a template's pieces, or why it cannot be. */
export type ReadPattern = { pieces: NamePiece[] } | { error: string };

/**
 * Reads what was typed for a template (`[Vocals] [Energy] – [Genre]`): each `[tag]` a slot for
 * one of `tags` (paths, any case), the rest words. A tag this device does not have (`?<uid>`)
 * stays as it is.
 */
export function readPattern(pattern: string, tags: readonly string[]): ReadPattern {
	const byLower = new Map(tags.map((t) => [t.toLowerCase(), t]));
	const pieces: NamePiece[] = [];
	let rest = pattern;
	while (rest !== "") {
		const open = rest.indexOf("[");
		if (open < 0) {
			pieces.push({ text: rest });
			break;
		}
		if (open > 0) {
			pieces.push({ text: rest.slice(0, open) });
		}
		const close = rest.indexOf("]", open);
		if (close < 0) {
			return { error: "A “[” is not closed." };
		}
		const wanted = rest.slice(open + 1, close).trim();
		const tag = isUnknownTag(wanted) ? wanted : byLower.get(wanted.toLowerCase());
		if (tag === undefined) {
			return { error: `There is no tag “${wanted}”.` };
		}
		pieces.push({ tag });
		rest = rest.slice(close + 1);
	}
	if (!pieces.some((p) => "tag" in p)) {
		return { error: "Put at least one [tag] in it." };
	}
	return { pieces };
}
