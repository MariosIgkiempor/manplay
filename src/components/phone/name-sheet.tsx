import { type FormEvent, useEffect, useRef, useState } from "react";
import { ScopeSwitch } from "#/components/item-sharing.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { BottomSheet, SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import type { Scope } from "#/lib/api.ts";
import { useNewItemScope } from "#/lib/use-item-sharing.tsx";

/** A name a phone asks for: for a new playlist or tag, or another one for an old. */
export interface NameAsk {
	title: string;
	/** The name it has now; none for something new. */
	initial?: string;
	/** Cleans the typed name; null when it cannot be used. */
	parse: (raw: string) => string | null;
	/** `scope` is who gets something new, when the person chose. */
	onName: (name: string, scope: Scope | undefined) => unknown;
}

export const nonBlankName = (raw: string) => raw.trim() || null;

/** Asks for a name in a sheet at the foot of the screen, with the keyboard up as it opens. */
export function NameSheet({ ask, onClose }: { ask: NameAsk | null; onClose: () => void }) {
	// While it sinks away it keeps showing what it held.
	const [kept, setKept] = useState<{ ask: NameAsk; opening: number } | null>(null);
	if (ask !== null && ask !== kept?.ask) {
		setKept({ ask, opening: (kept?.opening ?? 0) + 1 });
	}
	if (kept === null) {
		return null;
	}
	return (
		<BottomSheet open={ask !== null} label={kept.ask.title} onClose={onClose}>
			<NameForm key={kept.opening} ask={kept.ask} open={ask !== null} onDone={onClose} />
		</BottomSheet>
	);
}

function NameForm({ ask, open, onDone }: { ask: NameAsk; open: boolean; onDone: () => void }) {
	const input = useRef<HTMLInputElement>(null);
	const [name, setName] = useState(ask.initial ?? "");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);
	const scope = useNewItemScope();
	const isNew = ask.initial === undefined;
	useEffect(() => {
		// After the sheet has taken the focus for itself, in the same press, so the keyboard comes up.
		if (open) {
			queueMicrotask(() => input.current?.select());
		}
	}, [open]);
	const submit = async (e: FormEvent) => {
		e.preventDefault();
		const parsed = ask.parse(name);
		if (parsed === null) {
			setError("Names can't contain /");
			return;
		}
		setBusy(true);
		try {
			await ask.onName(parsed, scope.value);
			onDone();
		} catch (failure) {
			setError(String(failure));
			setBusy(false);
		}
	};
	return (
		<form onSubmit={(e) => void submit(e)}>
			<SheetHead title={ask.title} />
			<div className="flex flex-col gap-3 px-5 pt-4 pb-2">
				{isNew && scope.prop && (
					<ScopeSwitch value={scope.prop.value} onChange={scope.prop.onChange} />
				)}
				{/* The button beside the field, not under it, where the keyboard would cover it. */}
				<div className="flex gap-2">
					<Input
						ref={input}
						value={name}
						disabled={busy}
						aria-label="Name"
						aria-invalid={error !== null || undefined}
						placeholder="Name"
						enterKeyHint="done"
						autoCapitalize="sentences"
						onChange={(e) => {
							setName(e.target.value);
							setError(null);
						}}
						className="h-11 flex-1"
					/>
					<Button type="submit" className="h-11 px-5" disabled={busy || name.trim() === ""}>
						{isNew ? "Create" : "Save"}
					</Button>
				</div>
				{error && <ErrorLine>{error}</ErrorLine>}
			</div>
		</form>
	);
}
