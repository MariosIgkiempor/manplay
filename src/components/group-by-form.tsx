import { useQuery } from "@tanstack/react-query";
import { useId, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { TagPicker } from "#/components/tag-picker.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { listTags, smartFolderNameSchema } from "#/lib/api.ts";
import { hasSubtags, tagLeaf, tagPaths } from "#/lib/tag-tree.ts";

/** What a "Group by" folder is called until it is given a name. */
const nameFor = (by: readonly string[]) =>
	by.length === 0 ? "" : `By ${by.map(tagLeaf).join(", ")}`;

/** What a "Group by" folder is set to. */
export interface GroupBy {
	name: string;
	/** Tags by path, one level of groups each, in this order. */
	by: readonly string[];
}

/**
 * What a "Group by" folder groups by: the tags whose subtags its groups are, one level of groups per
 * tag in the order of the chips. `folder` is the one being changed; a new one is named here too.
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
	const tags = useQuery({ queryKey: ["tags"], queryFn: listTags }).data ?? [];
	const formId = useId();
	const nameId = useId();
	const [by, setBy] = useState(folder?.by ?? []);
	const [typed, setTyped] = useState(folder?.name ?? "");
	const [saving, setSaving] = useState(false);
	const [failed, setFailed] = useState<string | null>(null);
	const name = smartFolderNameSchema.safeParse(typed.trim() === "" ? nameFor(by) : typed);
	const paths = tagPaths(tags);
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
				// A tag with others under it first: each of those is a group.
				offered={[
					...paths.filter((path) => hasSubtags(tags, path)),
					...paths.filter((path) => !hasSubtags(tags, path)),
				].map((path) => ({ name: path }))}
				join="then"
				chipClass="bg-primary/15"
				listAfterPick="closed"
				autoFocus
			/>
			{folder === undefined && (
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
					disabled={saving || by.length === 0 || !name.success}
				>
					{folder === undefined ? "Create" : "Save"}
				</Button>
			</FormFooter>
		</form>
	);
}
