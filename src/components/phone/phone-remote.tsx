import { CircleDot, Drum, Users } from "lucide-react";
import type { ReactNode } from "react";
import { ClashPanel } from "#/components/clashes.tsx";
import { WaitingForChoice } from "#/components/library-changes.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState, Page } from "#/components/page.tsx";
import { PhoneButton, PhoneLink } from "#/components/phone/phone-rows.tsx";
import { RemoteMembers } from "#/components/remote-library-members.tsx";
import { RemoteSettings } from "#/components/remote-library-settings.tsx";
import { Group } from "#/components/screen.tsx";
import { useSubtagClashCount } from "#/components/subtag-clashes.tsx";
import { useDetail } from "#/context/detail-context.ts";
import { useListMotion } from "#/lib/list-motion.ts";
import type { RemoteTab } from "#/lib/place-routes.ts";
import {
	useClashes,
	useDifferingCues,
	useFileRemovals,
	useLibrarySyncStatus,
} from "#/lib/queries.ts";
import type { JoinedLibrary } from "#/lib/use-remote-library.ts";
import { useStartAtTop } from "#/lib/use-start-at-top.ts";

export const PHONE_TITLE: Record<RemoteTab, string> = {
	sync: "Waiting for you",
	members: "Members",
	history: "History",
	settings: "Remote Library",
};

const songs = (count: number) => `${count.toLocaleString()} ${count === 1 ? "song" : "songs"}`;

/** Songs whose own cues or tags need a choice, each kind answered in its details. */
function SongsToSettle({ differingCues }: { differingCues: number }) {
	const detail = useDetail();
	const subtagClashes = useSubtagClashCount();
	return (
		differingCues + subtagClashes > 0 && (
			<Group title="Songs to settle">
				{differingCues > 0 && (
					<PhoneButton
						icon={<Drum />}
						label="Cues that differ"
						trailing={songs(differingCues)}
						tone="warn"
						onClick={() => detail.open({ kind: "differingCues" })}
					/>
				)}
				{subtagClashes > 0 && (
					<PhoneButton
						icon={<CircleDot />}
						label="Subtag clashes"
						trailing={songs(subtagClashes)}
						tone="warn"
						onClick={() => detail.open({ kind: "subtagClashes" })}
					/>
				)}
			</Group>
		)
	);
}

/** Everything in the library that waits for an answer from this person, and nothing else. */
function WaitingForYou() {
	const reads = [
		useLibrarySyncStatus(),
		useFileRemovals(),
		useClashes(),
		useDifferingCues(),
	] as const;
	const subtagClashes = useSubtagClashCount();
	// An answer given slides what is below it up.
	const moveCards = useListMotion();
	return (
		<Page title={PHONE_TITLE.sync} record="warn">
			<Loaded
				queries={reads}
				what="what waits for you"
				placeholder={
					<Group>
						<ListPlaceholder rows={5} />
					</Group>
				}
			>
				{({ hold }, removals, clashes, differingCues) => {
					const nothing =
						hold === null &&
						removals.length + clashes.length + differingCues.length + subtagClashes === 0;
					return (
						<div ref={moveCards}>
							<WaitingForChoice hold={hold} removals={removals} titleHidden />
							<ClashPanel />
							<SongsToSettle differingCues={differingCues.length} />
							{nothing && (
								<EmptyState kind="done" title="Nothing needs you">
									Tags, playlists and cues travel on their own.
								</EmptyState>
							)}
						</div>
					);
				}}
			</Loaded>
		</Page>
	);
}

function pageOf(tab: RemoteTab, library: JoinedLibrary, onLeave: () => void): ReactNode {
	switch (tab) {
		case "members":
			return (
				<Page title={PHONE_TITLE.members} record="plain">
					<RemoteMembers place={library.place} />
				</Page>
			);
		case "settings":
			return (
				<Page title={PHONE_TITLE.settings} record="plain">
					<Group>
						<PhoneLink
							to="/remote"
							search={{ tab: "members" }}
							icon={<Users />}
							label="Members"
							tone="plain"
						/>
					</Group>
					<RemoteSettings library={library} onLeave={onLeave} />
				</Page>
			);
		default:
			return <WaitingForYou />;
	}
}

/**
 * The Remote Library on a phone: each part is a page of its own, reached from the Sync tab, where
 * a computer has tabs. Its history is the History page.
 */
export function PhoneRemote({
	library,
	tab,
	onLeave,
}: {
	library: JoinedLibrary;
	tab: RemoteTab;
	onLeave: () => void;
}) {
	const top = useStartAtTop(tab);
	return (
		<div ref={top} key={tab} className="contents">
			{pageOf(tab, library, onLeave)}
		</div>
	);
}
