import { useMutation, useQuery } from "@tanstack/react-query";
import { ListMusic, Sparkles, Tag } from "lucide-react";
import { type ReactNode, useState } from "react";
import { ConfirmDialog } from "#/components/confirm-dialog.tsx";
import { InlineInput } from "#/components/inline-edit.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { type Clash, clashCombinePreview, type ItemKind, resolveClash } from "#/lib/api.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { askName, nonBlankName } from "#/lib/phone-name.ts";
import { useClashes, useRefreshItems } from "#/lib/queries.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

const KIND: Record<ItemKind, { label: string; icon: ReactNode }> = {
	tag: { label: "Tag", icon: <Tag /> },
	playlist: { label: "Playlist", icon: <ListMusic /> },
	smart_playlist: { label: "Smart playlist", icon: <Sparkles /> },
};

const songs = (n: number) => `${n} ${n === 1 ? "song" : "songs"}`;

type Side = Clash["keeps"];
type Which = "keeps" | "held";

/** "Yours" for an item that is only here, "Shared" for one everyone has. */
function describe(side: Side, kind: ItemKind): string {
	const owner = side.scope === "local" ? "Yours, only on this device" : "Shared";
	return kind === "smart_playlist" ? owner : `${owner}, ${songs(side.songs)}`;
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
	const word = KIND[clash.kind].label.toLowerCase();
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
					: `${songs(data.songs)} from your local ${word} become visible to everyone in the library. The shared ${word} keeps the name and your local one goes away.`
				: `The two ${word}s become one for everyone in the library, with the songs of both.`}
			{combine.isError && <ErrorLine className="mt-2">{String(combine.error)}</ErrorLine>}
		</ConfirmDialog>
	);
}

function SideLine({
	clash,
	side,
	which,
	renaming,
	onRename,
	onSubmit,
	onCancel,
}: {
	clash: Clash;
	side: Side;
	which: Which;
	renaming: boolean;
	onRename: () => void;
	onSubmit: (name: string) => void;
	onCancel: () => void;
}) {
	const phone = usePhoneLayout();
	if (phone) {
		// Its name first and whole: where both are shared, it is all that tells them apart.
		return (
			<div className="flex items-center gap-3 pt-2 text-sm">
				<div className="min-w-0 flex-1">
					<p className="break-words">{side.name}</p>
					<p className="text-muted-foreground text-xs">{describe(side, clash.kind)}</p>
				</div>
				<Button
					variant="outline"
					className="h-11 px-4"
					aria-label={`Rename ${side.name}`}
					onClick={onRename}
				>
					Rename
				</Button>
			</div>
		);
	}
	return (
		<div className="flex min-h-7 items-center gap-2 text-sm">
			{renaming ? (
				<InlineInput
					initial={clash.name}
					label={`New name for ${side.name}`}
					parse={(v) => v.trim() || null}
					onCommit={onSubmit}
					onCancel={onCancel}
				/>
			) : (
				<>
					<span className="min-w-0 flex-1 truncate text-muted-foreground">
						{describe(side, clash.kind)}
						{which === "held" && <span className="text-warning"> · shown as “{side.name}”</span>}
					</span>
					<Button size="xs" variant="outline" onClick={onRename}>
						{renameLabel(side)}
					</Button>
				</>
			)}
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
	const kind = KIND[clash.kind];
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
				<span className="text-muted-foreground [&_svg]:size-4">{kind.icon}</span>
				<span className="min-w-0 flex-1 truncate font-medium text-sm">{clash.name}</span>
				<Button
					size="xs"
					className="max-sm:h-11 max-sm:px-4 max-sm:text-sm"
					onClick={() => setCombining(true)}
				>
					Combine
				</Button>
			</div>
			{(["keeps", "held"] as const).map((which) => (
				<SideLine
					key={which}
					clash={clash}
					side={clash[which]}
					which={which}
					renaming={renaming === which}
					onRename={() => (phone ? askNewName(which) : setRenaming(which))}
					onCancel={() => setRenaming(null)}
					onSubmit={(name) => {
						setRenaming(null);
						rename.mutate({ side: which, name });
					}}
				/>
			))}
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
		<Group
			title="Clashes"
			count={count}
			description="Two items have the same name. Combine them, or rename one."
		>
			<div className="[--diff-inset:1.25rem] [&_li:last-child]:border-b-0 [&_section]:border-b-0">
				<ClashList />
			</div>
		</Group>
	);
}
