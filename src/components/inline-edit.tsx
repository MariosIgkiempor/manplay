import {
	type KeyboardEvent,
	type ReactNode,
	type SyntheticEvent,
	useEffect,
	useRef,
	useState,
} from "react";
import { SuggestInput } from "#/components/ui/suggest-input.tsx";
import { handFocusBack } from "#/lib/keys.ts";
import { cn } from "#/lib/utils.ts";

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** What a field edited in place hands focus back to: the row or item it sits in. */
const ROW = "[role=option], [role=row], [role=treeitem], [role=menuitem], a[href], [tabindex]";

/**
 * A text field that replaces a value in place. Enter or leaving the field saves, Escape cancels.
 * Keys and clicks stay inside, so the list around it does not play, select or navigate.
 */
export function InlineInput({
	initial,
	label,
	onCommit,
	onCancel,
	parse = (v) => v.trim(),
	suggestions,
	className,
	inputMode,
	placeholder,
}: {
	initial: string;
	label: string;
	/** Called with the parsed value when it differs from `initial`. */
	onCommit: (value: string) => void;
	onCancel: () => void;
	/** Cleans the typed text; `null` marks it invalid and keeps the field open. */
	parse?: ((raw: string) => string | null) | undefined;
	suggestions?: readonly string[] | undefined;
	className?: string | undefined;
	inputMode?: "numeric" | "text" | undefined;
	/** Shown faintly while the field is empty. */
	placeholder?: string | undefined;
}) {
	const [text, setText] = useState(initial);
	const [invalid, setInvalid] = useState(false);
	const done = useRef(false);
	const input = useRef<HTMLInputElement>(null);
	useEffect(() => input.current?.select(), []);

	const commit = () => {
		if (done.current) {
			return;
		}
		const value = parse(text);
		if (value === null) {
			setInvalid(true);
			input.current?.focus();
			return;
		}
		done.current = true;
		if (value === initial.trim()) {
			onCancel();
		} else {
			onCommit(value);
		}
	};
	/** After Enter or Escape, focus goes back to the row the field is in, or to the list's cursor. */
	const handBack = () => {
		const row = input.current?.parentElement?.closest<HTMLElement>(ROW);
		handFocusBack(row ?? null, { force: row != null });
	};
	const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
		e.stopPropagation();
		if (e.key === "Enter") {
			e.preventDefault();
			commit();
			if (done.current) {
				handBack();
			}
		} else if (e.key === "Escape") {
			e.preventDefault();
			done.current = true;
			onCancel();
			handBack();
		}
	};
	return (
		<SuggestInput
			ref={input}
			autoFocus
			value={text}
			aria-label={label}
			aria-invalid={invalid || undefined}
			inputMode={inputMode}
			placeholder={placeholder}
			suggestions={suggestions ?? []}
			onValueChange={(next) => {
				setText(next);
				setInvalid(false);
			}}
			onKeyDown={onKeyDown}
			onBlur={commit}
			onClick={stop}
			onDoubleClick={stop}
			onMouseDown={stop}
			onContextMenu={stop}
			className={cn(
				"h-7 w-full min-w-0 rounded-md border border-ring bg-background px-1.5 text-sm outline-none ring-3 ring-ring/25",
				"aria-invalid:border-destructive aria-invalid:ring-destructive/25",
				className,
			)}
		/>
	);
}

/**
 * A value that opens a field over itself when clicked. Shows `placeholder` faintly while empty, so
 * empty cells still read as editable.
 */
export function InlineEdit({
	value,
	label,
	onCommit,
	parse,
	suggestions,
	placeholder = "–",
	className,
	inputMode,
	hint,
	display,
}: {
	value: string;
	label: string;
	/** What the button shows for a set value in place of its text, e.g. a key as a chip. */
	display?: ReactNode;
	/** Hover text; defaults to "Edit <label>". */
	hint?: string;
	onCommit: (value: string) => void;
	parse?: ((raw: string) => string | null) | undefined;
	suggestions?: readonly string[] | undefined;
	placeholder?: string;
	className?: string | undefined;
	inputMode?: "numeric" | "text" | undefined;
}) {
	const [editing, setEditing] = useState(false);
	const shown = (
		<button
			type="button"
			data-hint={hint ?? `Edit ${label.toLowerCase()}`}
			aria-label={`${label}: ${value || "not set"}. Edit`}
			onClick={(e) => {
				e.stopPropagation();
				setEditing(true);
			}}
			onDoubleClick={stop}
			// Enter edits this value; it must not also play the row.
			onKeyDown={(e) => e.key === "Enter" && e.stopPropagation()}
			className={cn(
				"-mx-1.5 h-7 w-[calc(100%+0.75rem)] truncate rounded-md px-1.5 text-left tabular-nums outline-none",
				"hover:bg-foreground/5 hover:ring-1 hover:ring-border focus-visible:ring-2 focus-visible:ring-ring/60",
				value === "" && "text-muted-foreground/50",
				className,
				editing && "invisible",
			)}
		>
			{value === "" ? placeholder : (display ?? value)}
		</button>
	);
	if (!editing) {
		return shown;
	}
	// The value keeps its room under the field, so nothing beside it moves.
	return (
		<span className="relative flex min-w-0">
			{shown}
			<InlineInput
				initial={value}
				label={label}
				parse={parse}
				suggestions={suggestions}
				inputMode={inputMode}
				className={cn(
					className,
					"motion-pop absolute inset-y-0 left-0 z-10 h-full w-20 origin-left animate-in fade-in-0 zoom-in-95 motion-reduce:animate-none",
				)}
				onCancel={() => setEditing(false)}
				onCommit={(v) => {
					setEditing(false);
					onCommit(v);
				}}
			/>
		</span>
	);
}
