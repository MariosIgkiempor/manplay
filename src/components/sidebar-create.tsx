import { Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { ScopeSwitch } from "#/components/item-sharing.tsx";
import { ErrorLine } from "#/components/page.tsx";
import type { Scope } from "#/lib/api.ts";
import { type TourTarget, tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

/** The + that starts a new playlist or tag as a row named in place. */
export function AddButton({
	label,
	onClick,
	className,
	tour,
}: {
	label: string;
	onClick: () => void;
	className?: string;
	tour?: TourTarget;
}) {
	return (
		<button
			type="button"
			aria-label={label}
			data-hint={label}
			{...(tour === undefined ? {} : tourTarget(tour))}
			onClick={(e) => {
				e.preventDefault();
				e.stopPropagation();
				onClick();
			}}
			className={cn(
				"grid size-5 shrink-0 place-items-center rounded text-muted-foreground outline-none transition-colors hover:bg-background/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 [&_svg]:size-3.5",
				className,
			)}
		>
			<Plus />
		</button>
	);
}

/**
 * A new row waiting for its name, focused so you can type. Enter creates it; Escape, clicking
 * elsewhere or an empty name drops it. A failed create keeps the name and says why.
 */
export function NewRow({
	icon,
	indent = 8,
	placeholder,
	parse,
	refusal = "Names can't contain /",
	onCreate,
	onCancel,
	scope,
	tour,
}: {
	icon: ReactNode;
	/** Left padding in px, to sit at the level it is created at. */
	indent?: number;
	placeholder: string;
	/** Cleans the typed name; null when it cannot be used. */
	parse: (raw: string) => string | null;
	/** Said of a name it cannot use. */
	refusal?: string;
	onCreate: (name: string) => Promise<unknown>;
	onCancel: () => void;
	/** Shared or private for the new item, chosen in the row (only while in a shared library). */
	scope?: { value: Scope; onChange: (next: Scope) => void } | undefined;
	/** The tutorial's name for the field. */
	tour?: TourTarget;
}) {
	const [name, setName] = useState("");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const row = useRef<HTMLDivElement>(null);
	// Focusing the field shows the field alone; the choice under it has to be in view too.
	useEffect(() => row.current?.scrollIntoView({ block: "nearest" }), []);
	const submit = async () => {
		const parsed = parse(name);
		if (parsed === null) {
			if (name.trim() === "") {
				onCancel();
			} else {
				setError(refusal);
			}
			return;
		}
		setBusy(true);
		setError(null);
		try {
			await onCreate(parsed);
			onCancel();
		} catch (e) {
			setError(String(e));
			setBusy(false);
		}
	};
	return (
		<div ref={row}>
			<div
				className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-2 gap-y-1 rounded-md bg-muted py-1 pr-1 text-sm"
				style={{ paddingLeft: indent }}
			>
				<span className="shrink-0 text-muted-foreground [&_svg]:size-4">{icon}</span>
				<input
					// biome-ignore lint/a11y/noAutofocus: the row exists only to be named
					autoFocus
					value={name}
					disabled={busy}
					placeholder={placeholder}
					aria-label={placeholder}
					{...(tour === undefined ? {} : tourTarget(tour))}
					aria-invalid={error !== null || undefined}
					onChange={(e) => {
						setName(e.target.value);
						setError(null);
					}}
					onKeyDown={(e) => {
						e.stopPropagation();
						if (e.key === "Enter") {
							e.preventDefault();
							void submit();
						} else if (e.key === "Escape") {
							e.preventDefault();
							onCancel();
						}
					}}
					onBlur={(e) => {
						// Moving to the row's own scope switch keeps it open.
						if (!busy && !row.current?.contains(e.relatedTarget)) {
							onCancel();
						}
					}}
					className="h-6 min-w-0 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
				/>
				{scope && (
					<div className="col-start-2 pb-0.5">
						<ScopeSwitch compact value={scope.value} onChange={scope.onChange} />
					</div>
				)}
			</div>
			{error && <ErrorLine className="px-2 pt-0.5">{error}</ErrorLine>}
		</div>
	);
}
