import { type FormEvent, useEffect, useRef, useState } from "react";
import { ScopeSwitch } from "#/components/item-sharing.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { BottomSheet } from "#/components/phone/bottom-sheet.tsx";
import { BarButton } from "#/components/phone/phone-buttons.tsx";
import { Input } from "#/components/ui/input.tsx";
import { closeNameSheet, type NameAsk, useNameAsk } from "#/lib/phone-name.ts";
import { useNewItemScope } from "#/lib/use-item-sharing.tsx";

/**
 * The phone's one way to name something, new or old: a sheet at the foot of the screen, with the
 * keyboard up as it opens. `askName` opens it.
 */
export function NameSheet() {
	const ask = useNameAsk();
	// While it sinks away it keeps showing what it held.
	const [kept, setKept] = useState<{ ask: NameAsk; opening: number } | null>(null);
	if (ask !== null && ask !== kept?.ask) {
		setKept({ ask, opening: (kept?.opening ?? 0) + 1 });
	}
	if (kept === null) {
		return null;
	}
	return (
		<BottomSheet open={ask !== null} label={kept.ask.title} onClose={closeNameSheet}>
			<NameForm key={kept.opening} ask={kept.ask} open={ask !== null} onDone={closeNameSheet} />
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
			setError(ask.refusal ?? "Names can't contain /");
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
			{/* Its buttons over the field, not under it, where the keyboard would cover them. */}
			<div className="grid grid-cols-[1fr_auto_1fr] items-center gap-1 px-2">
				<BarButton onClick={onDone} className="justify-self-start">
					Cancel
				</BarButton>
				<h2 className="min-w-0 truncate font-semibold text-[1.0625rem]">{ask.title}</h2>
				<BarButton
					type="submit"
					strong
					disabled={busy || (!ask.mayBeBlank && name.trim() === "")}
					className="justify-self-end"
				>
					{isNew ? "Create" : "Save"}
				</BarButton>
			</div>
			<div className="flex flex-col gap-3 px-5 pt-3 pb-2">
				{ask.about && <p className="text-muted-foreground text-sm">{ask.about}</p>}
				{ask.scoped && scope.prop && (
					<ScopeSwitch value={scope.prop.value} onChange={scope.prop.onChange} />
				)}
				<Input
					ref={input}
					value={name}
					disabled={busy}
					aria-label="Name"
					aria-invalid={error !== null || undefined}
					placeholder={ask.placeholder ?? "Name"}
					enterKeyHint="done"
					data-tour={ask.tour}
					autoCapitalize="sentences"
					onChange={(e) => {
						setName(e.target.value);
						setError(null);
					}}
					className="h-11"
				/>
				{error && <ErrorLine>{error}</ErrorLine>}
			</div>
		</form>
	);
}
