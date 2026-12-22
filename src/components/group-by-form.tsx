import { useId, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { TagPicker } from "#/components/tag-picker.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { smartFolderNameSchema } from "#/lib/api.ts";
import { type TagNode, tagLeaf } from "#/lib/tag-tree.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** What a "Group by" folder is called until it is given a name. */
const nameFor = (by: readonly string[]) =>
	by.length === 0 ? "" : `By ${by.map(tagLeaf).join(", ")}`;

/** The tutorial points at a tag that fills a folder with more than one playlist. */
const tourOf = (tag: TagNode) => (tag.children.length > 1 ? "group-by-tag" : undefined);

/** What a "Group by" folder is set to. */
export interface GroupBy {
	name: string;
	/** Tags by path, in the order they nest. */
	by: readonly string[];
}

/**
 * What a "Group by" folder groups by: the tags whose subtags each get a playlist in it, one level of
 * groups per tag but the last, in the order of the chips. `folder` is the one being changed; a new
 * one is named here too, or after its tags on a phone.
 */
export function GroupByForm({
	folder,
	onSave,
	onDone,
}: {
	folder?: GroupBy;
	/** Rejects with why it could not be saved. */
	onSave: (next: GroupBy) => Promise<unknown>;
	onDone: () => void;
}) {
	// A phone names things in its name sheet: a new folder starts as "By Genre", to rename from its menu.
	const named = !usePhoneLayout() && folder === undefined;
	const formId = useId();
	const nameId = useId();
	const [by, setBy] = useState(folder?.by ?? []);
	const [typed, setTyped] = useState(folder?.name ?? "");
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const name = smartFolderNameSchema.safeParse(typed.trim() === "" ? nameFor(by) : typed);
	const problem = by.length > 0 && !name.success ? name.error.issues[0]?.message : failed;
	const save = async () => {
		if (!name.success) {
			return;
		}
		setSaving(true);
		try {
			await onSave({ name: name.data, by });
			onDone();
		} catch (e) {
			setFailed(String(e));
			setSaving(false);
		}
	};
	return (
		<form
			id={formId}
			className="space-y-3"
			onSubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			<TagPicker
				chosen={by}
				onChange={setBy}
				offers={() => true}
				join="then"
				chipClass="bg-primary/15"
				listAfterPick="closed"
				autoFocus
				tour={tourOf}
			/>
			{named && (
				<div className="flex items-center gap-3">
					<label htmlFor={nameId} className="text-muted-foreground text-sm">
						Name
					</label>
					<Input
						id={nameId}
						value={typed}
						onChange={(e) => setTyped(e.target.value)}
						placeholder={nameFor(by)}
					/>
				</div>
			)}
			<FormFooter status={problem} warn>
				<Button type="button" size="sm" variant="ghost" onClick={onDone}>
					Cancel
				</Button>
				<Button
					type="submit"
					form={formId}
					size="sm"
					{...tourTarget("group-by-create")}
					disabled={saving || by.length === 0 || !name.success}
				>
					{folder === undefined ? "Create" : "Save"}
				</Button>
			</FormFooter>
		</form>
	);
}
