import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { ITEM_ICON } from "#/components/item-icon.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type Clash, clashCombinePreview, type ItemKind, resolveClash } from "#/lib/api.ts";
import { countOf } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useClashes, useRefreshItems } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

/** The kind of item, in a sentence: "the two playlists". */
const KIND_WORD: Record<ItemKind, string> = {
	tag: "tag",
	playlist: "playlist",
	smart_playlist: "smart playlist",
};

type Side = Clash["keeps"];
type Which = "keeps" | "held";

/** "Yours" for an item that is only here, "Shared" for one everyone has. */
function describe(side: Side, kind: ItemKind): string {
	const owner = side.scope === "local" ? "Yours, only on this device" : "Shared";
	return kind === "smart_playlist" ? owner : `${owner}, ${countOf(side.songs, "song")}`;
}

function renameLabel(side: Side): string {
	return side.scope === "local" ? "Rename mine" : "Rename shared";
}

/** What combining does, in words, before anything is sent. */
function CombineDialog({
	clash,
	onClose,
	onDone,
}: {
	clash: Clash;
	onClose: () => void;
	onDone: () => Promise<void>;
}) {
	const preview = useQuery({
		queryKey: ["clash-combine", clash.id],
		queryFn: () => clashCombinePreview(clash.id),
		gcTime: 0,
	});
	const combine = useMutation({
		mutationFn: () => resolveClash(clash.id, "combine"),
		onSuccess: async () => {
			await onDone();
			onClose();
		},
	});
	const data = preview.data;
	if (!data) {
		return null;
	}
	const word = KIND_WORD[clash.kind];
	return (
		<ConfirmDialog
			title={`Combine the two “${clash.name}”?`}
			confirmLabel="Combine"
			busy={combine.isPending}
			onCancel={onClose}
			onConfirm={() => combine.mutate()}
		>
			{data.sharesLocal
				? clash.kind === "smart_playlist"
					? "Your local smart playlist is replaced by the shared one and its rules."
					: `${countOf(data.songs, "song")} from your local ${word} become visible to everyone in the library. The shared ${word} keeps the name and your local one goes away.`
				: `The two ${word}s become one for everyone in the library, with the songs of both.`}
			{combine.isError && <ErrorLine className="mt-2">{String(combine.error)}</ErrorLine>}
		</ConfirmDialog>
	);
}

const SIDE_LINE = "flex min-h-7 items-center gap-2 text-sm max-sm:gap-3 max-sm:pt-2";

/**
 * One side of a clash: whose it is and how many songs, and the press that renames it. On a phone
 * its name comes first and whole: where both are shared, it is all that tells them apart.
 */
function SideLine({
	kind,
	side,
	which,
	onRename,
}: {
	kind: ItemKind;
	side: Side;
	which: Which;
	onRename: () => void;
}) {
	return (
		<div className={SIDE_LINE}>
			<p className="min-w-0 flex-1 sm:truncate">
				<span className="block break-words sm:hidden">{side.name}</span>
				<span className="text-muted-foreground max-sm:block max-sm:text-xs">
					{describe(side, kind)}
				</span>
				{which === "held" && (
					<span className="text-warning max-sm:hidden"> · shown as “{side.name}”</span>
				)}
			</p>
			<Button
				size="xs"
				variant="outline"
				className="max-sm:h-11 max-sm:px-4 max-sm:text-sm"
				onClick={onRename}
			>
				<span className="max-sm:hidden">{renameLabel(side)}</span>
				<span className="sm:hidden">
					Rename<span className="sr-only"> {side.name}</span>
				</span>
			</Button>
		</div>
	);
}

function ClashRow({ clash, onDone }: { clash: Clash; onDone: () => Promise<void> }) {
	const [combining, setCombining] = useState(false);
	const phone = usePhoneLayout();
	const [renaming, setRenaming] = useState<Which | null>(null);
	const rename = useMutation({
		mutationFn: ({ side, name }: { side: Which; name: string }) =>
			resolveClash(clash.id, side === "keeps" ? "renameKeeps" : "renameHeld", name),
		onSuccess: onDone,
	});
	const askNewName = (which: Which) =>
		askName({
			title: `Rename “${clash[which].name}”`,
			initial: clash[which].name,
			parse: nonBlankName,
			onName: (name) => name !== clash.name && rename.mutateAsync({ side: which, name }),
		});
	return (
		<li className="space-y-1 border-b px-[var(--diff-inset)] py-3">
			<div className="flex items-center gap-2">
				<span className="text-muted-foreground [&_svg]:size-4">{ITEM_ICON[clash.kind]}</span>
				<span className="min-w-0 flex-1 truncate font-medium text-sm">{clash.name}</span>
				<Button
					size="xs"
					className="max-sm:h-11 max-sm:px-4 max-sm:text-sm"
					onClick={() => setCombining(true)}
				>
					Combine
				</Button>
			</div>
			{(["keeps", "held"] as const).map((which) =>
				renaming === which ? (
					<div key={which} className={SIDE_LINE}>
						<InlineInput
							initial={clash.name}
							label={`New name for ${clash[which].name}`}
							parse={(v) => v.trim() || null}
							onCommit={(name) => {
								setRenaming(null);
								rename.mutate({ side: which, name });
							}}
							onCancel={() => setRenaming(null)}
						/>
					</div>
				) : (
					<SideLine
						key={which}
						kind={clash.kind}
						side={clash[which]}
						which={which}
						onRename={() => (phone ? askNewName(which) : setRenaming(which))}
					/>
				),
			)}
			{rename.isError && <ErrorLine>{String(rename.error)}</ErrorLine>}
			{combining && (
				<CombineDialog clash={clash} onClose={() => setCombining(false)} onDone={onDone} />
			)}
		</li>
	);
}

/**
 * Items with the same name on two sides (yours and a shared one, or shared by two devices at
 * once). Until settled both show in the sidebar, the shared one under a held name.
 */
function ClashList() {
	const clashes = useClashes();
	const refresh = useRefreshItems();
	const list = clashes.data ?? [];
	if (list.length === 0) {
		return null;
	}
	return (
		<section aria-label="Clashes" className="border-b">
			<ul {...LIST_GROUP}>
				{list.map((c) => (
					<ClashRow key={c.id} clash={c} onDone={refresh} />
				))}
			</ul>
		</section>
	);
}

/** The clashes as a group of their own. Nothing when there are none. */
export function ClashPanel() {
	const count = useClashes().data?.length ?? 0;
	if (count === 0) {
		return null;
	}
	return (
		<Group title="Clashes" count={count}>
			<div className="[--diff-inset:1.25rem] [&_li:last-child]:border-b-0 [&_section]:border-b-0">
				<ClashList />
			</div>
		</Group>
	);
}
