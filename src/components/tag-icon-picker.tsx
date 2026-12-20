import { type UseMutationResult, useMutation } from "@tanstack/react-query";
import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { SmilePlus, X } from "lucide-react";
import { useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { TagIconGlyph } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { setTagIcon, type TagIcon } from "#/lib/api.ts";
import { usePageEdit } from "#/lib/page-edit.ts";
import { useRefreshItems } from "#/lib/queries.ts";
import { canDraw, EMOJI_CHOICES, parseEmoji, TAG_SYMBOLS } from "#/lib/tag-icons.ts";
import { cn } from "#/lib/utils.ts";

const sameIcon = (a: TagIcon | null, b: TagIcon) =>
	a !== null &&
	a.kind === b.kind &&
	(a.kind === "symbol" ? a.symbol === (b as typeof a).symbol : a.emoji === (b as typeof a).emoji);

const CELL =
	"flex size-9 max-sm:h-11 max-sm:w-full items-center justify-center rounded-md text-xl outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-primary/15 aria-pressed:text-primary aria-pressed:ring-1 aria-pressed:ring-primary/40 [&_svg]:size-[18px]";

const GRID = "m-0 grid min-w-0 grid-cols-6 gap-1 border-0 p-0";

interface IconTag {
	id: number;
	name: string;
	icon: TagIcon | null;
}

/**
 * The icon a tag shows in place of its name, on the tag's own page: pressing it grows a card of
 * the app's symbols and emoji to choose from, with a field for any other emoji.
 */
export function TagIconPicker({ tag }: { tag: IconTag | null }) {
	const [open, setOpen] = useState(false);
	usePageEdit(tag === null ? null : { kind: "tag", id: tag.id }, "icon", () => setOpen(true));
	if (tag === null) {
		return null;
	}
	const current = canDraw(tag.icon) ? tag.icon : null;
	return (
		<Popover open={open} onOpenChange={setOpen}>
			<PopoverTrigger
				aria-label={current ? `Change the icon of ${tag.name}` : `Give ${tag.name} an icon`}
				data-hint={current ? "Change icon" : "Add an icon, shown in place of the name"}
				className={cn(
					"flex size-7 shrink-0 items-center justify-center rounded-md text-lg outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/60 aria-expanded:bg-muted [&_svg]:size-[18px]",
					current === null && "text-muted-foreground/45 hover:text-foreground",
				)}
			>
				{current ? <TagIconGlyph icon={current} /> : <SmilePlus />}
			</PopoverTrigger>
			<GrowPopup
				overlap={36}
				title="Icon"
				className="w-max space-y-3 p-3"
				onKeyDown={(e) => e.stopPropagation()}
			>
				<TagIconChoices tag={tag} onSaved={() => setOpen(false)} />
			</GrowPopup>
		</Popover>
	);
}

/** Every icon a tag can have, each saved as it is pressed. */
export function TagIconChoices({ tag, onSaved }: { tag: IconTag; onSaved: () => void }) {
	const [typed, setTyped] = useState("");
	const refresh = useRefreshItems();
	const save = useMutation({
		mutationFn: (icon: TagIcon | null) => setTagIcon(tag.id, icon),
		onSuccess: async () => {
			onSaved();
			await refresh();
		},
	});
	const current = canDraw(tag.icon) ? tag.icon : null;
	const typedEmoji = parseEmoji(typed);
	const choose = (icon: TagIcon) => save.mutate(icon);
	return (
		<>
			<fieldset aria-label="Symbols" className={GRID}>
				{[...TAG_SYMBOLS].map(([symbol, Drawn]) => {
					const icon: TagIcon = { kind: "symbol", symbol };
					return (
						<button
							key={symbol}
							type="button"
							aria-label={symbol.replaceAll("-", " ")}
							aria-pressed={sameIcon(current, icon)}
							className={CELL}
							onClick={() => choose(icon)}
						>
							<Drawn />
						</button>
					);
				})}
			</fieldset>
			<fieldset aria-label="Emoji" className={GRID}>
				{EMOJI_CHOICES.map((emoji) => {
					const icon: TagIcon = { kind: "emoji", emoji };
					return (
						<button
							key={emoji}
							type="button"
							aria-label={emoji}
							aria-pressed={sameIcon(current, icon)}
							className={CELL}
							onClick={() => choose(icon)}
						>
							{emoji}
						</button>
					);
				})}
			</fieldset>
			<form
				className="flex items-center gap-2 border-hairline border-t pt-3"
				onSubmit={(e) => {
					e.preventDefault();
					if (typedEmoji !== null) {
						choose({ kind: "emoji", emoji: typedEmoji });
					}
				}}
			>
				<Input
					value={typed}
					className="h-8"
					aria-label="Any emoji"
					placeholder="Any other emoji"
					aria-invalid={typed.trim() !== "" && typedEmoji === null ? true : undefined}
					onChange={(e) => setTyped(e.currentTarget.value)}
				/>
				<Button type="submit" size="sm" disabled={typedEmoji === null}>
					Use
				</Button>
			</form>
			<PickerFooter current={current} save={save} />
		</>
	);
}

/** Under the grids: why the last pick did not save, and taking the icon away. */
function PickerFooter({
	current,
	save,
}: {
	current: TagIcon | null;
	save: UseMutationResult<void, Error, TagIcon | null>;
}) {
	if (current === null && !save.isError) {
		return null;
	}
	return (
		<FormFooter status={save.isError ? String(save.error) : undefined} warn>
			{current !== null && (
				<Button
					variant="ghost"
					size="sm"
					disabled={save.isPending}
					onClick={() => save.mutate(null)}
				>
					<X /> Show the name instead
				</Button>
			)}
		</FormFooter>
	);
}
