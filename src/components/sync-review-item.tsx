import { EyeOff } from "lucide-react";
import { type CSSProperties, type ReactNode, useId } from "react";
import { Pick } from "#/components/answer.tsx";
import { Change } from "#/components/change.tsx";
import { TickBox } from "#/components/file-ops.tsx";
import { Timeline } from "#/components/timeline.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useReview } from "#/context/review-context.ts";
import type { FieldMerge, Side } from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import type { Subject } from "#/lib/moments.ts";
import { TRASH } from "#/lib/platform.ts";
import { askedFields, reviewRow } from "#/lib/review-rows.ts";
import {
	type IncomingAction,
	ignoreFile,
	isSettled,
	type ThereChoice,
	type ThereFile,
	thereOptions,
} from "#/lib/sync-choices.ts";
import { nameOf, type ReviewItem, relOf } from "#/lib/sync-review-model.ts";
import { mergedSide } from "#/lib/tag-change.ts";
import { labelOf } from "#/lib/tag-preview.ts";

/** One side of a choice between the two copies: whose it is, then what it holds. */
function CopySide({ side, children }: { side: Side; children: ReactNode }) {
	const { destination } = useReview();
	return (
		<Pick.Side value={side}>
			<span>
				{side === "mine" ? "This device" : destination}{" "}
				<span className="font-semibold tabular-nums">{children}</span>
			</span>
		</Pick.Side>
	);
}

/** A tag both sides changed: what it was at the last sync, and the two values to choose from. */
function AskedField({ action, field }: { action: IncomingAction; field: FieldMerge }) {
	const { choiceOf, resolve } = useReview();
	const choice = choiceOf(action);
	const label = labelOf(field.field);
	const empty = <i className="font-normal">empty</i>;
	return (
		<Change.Asked label={label} was={field.base}>
			<Pick
				label={`${label} of ${nameOf({ side: "bring", action })}`}
				value={mergedSide(field, choice) ?? undefined}
				onPick={(side) =>
					resolve(action, { ...choice, fields: { ...choice?.fields, [field.field]: side } })
				}
			>
				<CopySide side="mine">{field.mine ?? empty}</CopySide>
				<CopySide side="theirs">{field.theirs ?? empty}</CopySide>
			</Pick>
		</Change.Asked>
	);
}

/** Under a choice: why it is asked, or what follows from the side chosen. */
function Aftermath({ children }: { children: ReactNode }) {
	return <span className="block pt-0.5 text-muted-foreground text-xs">{children}</span>;
}

/** What becomes of the copy not kept. */
const NOT_KEPT: Record<Side, string> = {
	mine: "The copy there is backed up first.",
	theirs: `Your file goes to the ${TRASH}.`,
};

/** A file whose copies cannot be combined: which one stays. */
function CopyChoice({ action }: { action: IncomingAction }) {
	const { choiceOf, resolve } = useReview();
	const choice = choiceOf(action);
	const kept = choice?.keep;
	const sizes: Record<Side, number | null> = { mine: action.localSize, theirs: action.size };
	const side = (which: Side) => {
		const size = sizes[which];
		return (
			<CopySide side={which}>
				{size !== null && <span className="whitespace-nowrap">{formatBytes(size)}</span>}
			</CopySide>
		);
	};
	return (
		<Change.Field label="File">
			<Pick
				label={`Which copy of ${nameOf({ side: "bring", action })} stays`}
				value={kept}
				onPick={(keep) => resolve(action, { ...choice, fields: choice?.fields ?? {}, keep })}
			>
				{side("mine")}
				{side("theirs")}
			</Pick>
			<Aftermath>
				{kept === undefined ? (action.note ?? "Changed on both sides") : NOT_KEPT[kept]}
			</Aftermath>
		</Change.Field>
	);
}

const THERE_WORD: Record<ThereChoice, string> = {
	pull: "Copy here",
	delete: "Delete there",
	leave: "Leave",
};

function ThereChoices({ file }: { file: ThereFile }) {
	const { there, chooseThere } = useReview();
	const chosen = there(file);
	const said = [file.note, chosen === "delete" ? "Backed up first" : null].filter(Boolean);
	return (
		<Change.Line>
			<Pick
				label={`What to do with ${file.key}`}
				value={chosen}
				onPick={(choice) => chooseThere([file], choice)}
			>
				{thereOptions(file).map((choice) => (
					<Pick.Side key={choice} value={choice}>
						{THERE_WORD[choice]}
					</Pick.Side>
				))}
			</Pick>
			{said.length > 0 && <Aftermath>{said.join(" · ")}</Aftermath>}
		</Change.Line>
	);
}

function IgnoreButton({ file }: { file: ThereFile }) {
	const { ignore } = useReview();
	return (
		<Button
			variant="ghost"
			size="icon-xs"
			aria-label={`Ignore ${file.key}`}
			data-hint="Ignore, undo under Ignored"
			onClick={() => ignore([ignoreFile(file)])}
		>
			<EyeOff />
		</Button>
	);
}

/** What the user chooses about a file, a line for each choice; most files have none. */
function Choices({ item }: { item: ReviewItem }) {
	if (item.side === "there") {
		return <ThereChoices file={item.file} />;
	}
	if (item.side === "send") {
		return null;
	}
	return item.action.kind === "conflict" ? (
		<CopyChoice action={item.action} />
	) : (
		askedFields(item.action).map((field) => (
			<AskedField key={field.field} action={item.action} field={field} />
		))
	);
}

/**
 * One file of the review as a row: its tick, what the sync does to it, and what the user chooses
 * about it. A file only there goes by its choice, and one both sides changed cannot run before it
 * is settled, so neither has a tick.
 */
export function ReviewRow({
	item,
	subject,
	aside,
	style,
}: {
	item: ReviewItem;
	/** The song it is; its file name where left out. */
	subject?: Subject;
	aside?: ReactNode;
	style?: CSSProperties;
}) {
	const controls = useReview();
	const tickId = useId();
	const action = item.side === "there" ? null : item.action;
	const on = action === null || controls.picked(action);
	const waits = item.side === "bring" && !isSettled(item.action, controls.choiceOf(item.action));
	const tick =
		action === null || waits ? null : (
			<TickBox
				id={tickId}
				label={relOf(item).join("/")}
				on={on}
				onChange={() => controls.toggle(action)}
			/>
		);
	return (
		<Timeline.Row
			row={reviewRow(item, controls, subject)}
			tick={tick}
			tickId={tick === null ? undefined : tickId}
			off={!on && !waits}
			style={style}
			aside={
				<>
					{aside}
					{item.side === "there" && <IgnoreButton file={item.file} />}
				</>
			}
		>
			<Choices item={item} />
		</Timeline.Row>
	);
}
