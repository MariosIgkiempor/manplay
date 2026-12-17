import { useEffect, useId, useState } from "react";
import { FieldRow } from "#/components/frame.tsx";
import { ForEveryone } from "#/components/library-wide.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { MoreInfo } from "#/components/ui/facts.tsx";
import { Input } from "#/components/ui/input.tsx";
import { useDeviceName, useLibraryHome, useRenameLibrary } from "#/lib/queries.ts";

/** The name other members of a shared library see this device as, saved when the field is left. */
export function DeviceNameRow() {
	const { name, save } = useDeviceName();
	const [draft, setDraft] = useState("");
	const inputId = useId();
	useEffect(() => {
		if (name.data !== undefined) {
			setDraft(name.data);
		}
	}, [name.data]);
	const commit = () => {
		if (name.data !== undefined && draft.trim() !== name.data) {
			save.mutate(draft, { onSuccess: setDraft });
		}
	};
	return (
		<FieldRow
			label="Device name"
			htmlFor={inputId}
			description={
				<>
					Your name to other members{" "}
					<MoreInfo hint="How other members see this device. Empty uses the device's own name." />
				</>
			}
		>
			<Input
				id={inputId}
				value={draft}
				disabled={name.data === undefined}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
			/>
			{save.isError && <ErrorLine compact>{String(save.error)}</ErrorLine>}
		</FieldRow>
	);
}

/**
 * The shared library's name, the same for every member: saved when the field is left, for
 * everyone at once (it is kept with the library, not on this device).
 */
export function LibraryNameRow() {
	const home = useLibraryHome().data;
	const rename = useRenameLibrary();
	const name = home && home.kind !== "none" ? home.name : null;
	const [draft, setDraft] = useState("");
	const inputId = useId();
	useEffect(() => {
		if (name !== null) {
			setDraft(name);
		}
	}, [name]);
	if (name === null) {
		return null;
	}
	const commit = () => {
		const next = draft.trim();
		if (next === "") {
			setDraft(name);
		} else if (next !== name) {
			rename.mutate(next, { onSuccess: setDraft, onError: () => setDraft(name) });
		}
	};
	return (
		<FieldRow label="Library name" htmlFor={inputId} description={<ForEveryone library={name} />}>
			<Input
				id={inputId}
				value={draft}
				disabled={rename.isPending}
				onChange={(e) => setDraft(e.target.value)}
				onBlur={commit}
				onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
			/>
			{rename.isError && <ErrorLine compact>{String(rename.error)}</ErrorLine>}
		</FieldRow>
	);
}
