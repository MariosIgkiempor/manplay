import { Link, useNavigate } from "@tanstack/react-router";
import { Cloud, FolderOpen, ListChecks, LogOut, Pause, Play, RefreshCw, Users } from "lucide-react";
import { useState } from "react";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { LeaveLibraryDialog } from "#/components/join-library.tsx";
import { EventsPlaceholder, Loaded } from "#/components/loaded.tsx";
import { PageErrors } from "#/components/mutation-errors.tsx";
import { EmptyState } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PHONE_TITLE, PhoneRemote } from "#/components/phone/phone-remote.tsx";
import { PlacePage } from "#/components/place-page.tsx";
import { SyncedFigure } from "#/components/place-settings.tsx";
import { PhoneHistory, RemoteHistory } from "#/components/remote-library-history.tsx";
import { RemoteMembers } from "#/components/remote-library-members.tsx";
import { RemoteSettings, UnavailableSongs } from "#/components/remote-library-settings.tsx";
import { RemoteSync } from "#/components/remote-library-sync.tsx";
import { FieldRow, Group, Screen } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { placeName } from "#/lib/library-place.ts";
import type { RemoteTab } from "#/lib/place-routes.ts";
import {
	useDevice,
	useLibraryHome,
	useLibrarySyncStatus,
	useRestore,
	useSetLibraryAuto,
	useSyncLibraryNow,
	useSyncTargets,
	useTracks,
} from "#/lib/queries.ts";
import { lastSyncText } from "#/lib/remote-library.ts";
import type { SyncDirection } from "#/lib/sync-choices.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { type JoinedLibrary, joinedLibrary, useRemoteState } from "#/lib/use-remote-library.ts";

/** A library left behind by a restore, waiting to be joined again. */
function RejoinRow() {
	const rejoin = useRestore().data?.rejoin ?? null;
	if (rejoin === null || rejoin.targetId === null) {
		return null;
	}
	return (
		<Group>
			<FieldRow
				label={`You were in ${rejoin.name ?? "a Remote Library"} before the restore.`}
				align="center"
			>
				<Button
					size="sm"
					variant="outline"
					render={<Link to="/backups/$targetId" params={{ targetId: rejoin.targetId }} />}
				>
					Rejoin…
				</Button>
			</FieldRow>
		</Group>
	);
}

/** Not in a Remote Library: what one is, and the two ways into one. */
export function NotSetUp() {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const add = (intent: "start" | "join") =>
		void navigate({ to: "/remote/add", search: { intent } });
	return (
		<Screen header={<PageHeader title="Remote Library" />}>
			<RejoinRow />
			<EmptyState
				icon={<Users />}
				title="One library on all your devices"
				action={
					<div className="flex flex-wrap justify-center gap-2">
						{/* A device that streams its songs has none to start a library with. */}
						{songs === "folder" && (
							<Button size="sm" onClick={() => add("start")} {...tourTarget("remote-start")}>
								Start a library
							</Button>
						)}
						<Button
							size="sm"
							variant={songs === "folder" ? "outline" : "default"}
							onClick={() => add("join")}
						>
							Join a library
						</Button>
					</div>
				}
			/>
			<UnavailableSongs />
		</Screen>
	);
}

/** Which library this is and where it is kept, then how much of it is there. */
function LibraryMeta({ library }: { library: JoinedLibrary }) {
	const tracks = useTracks().data;
	const { songs } = useDevice();
	const { place, name } = library;
	return (
		<>
			<span
				className="flex min-w-0 items-center gap-1"
				data-hint={place ? `${name}, kept in ${placeName(place)}` : name}
			>
				<Cloud className="size-3.5 shrink-0" />
				<span className="truncate">{name}</span>
			</span>
			{place?.kind === "target" && songs === "folder" && tracks && (
				<SyncedFigure synced={place.target.syncedTracks} total={tracks.length} />
			)}
		</>
	);
}

/** Sync now, and in the menu everything else done to the whole library. */
function Actions({
	library: { place },
	syncNow,
	onReview,
	onLeave,
}: {
	library: JoinedLibrary;
	syncNow: ReturnType<typeof useSyncLibraryNow>;
	onReview: () => void;
	onLeave: () => void;
}) {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const status = useLibrarySyncStatus().data;
	const paused = status?.auto === false;
	const setAuto = useSetLibraryAuto();
	const target = place?.kind === "target" ? place.target : null;
	// A device that streams its songs has no files to review, and nowhere else to keep an edit safe.
	const hasFiles = songs === "folder";
	return (
		<>
			<Button
				variant="outline"
				disabled={syncNow.isPending}
				data-hint={lastSyncText(status?.last ?? null)}
				onClick={() => syncNow.mutate()}
			>
				<RefreshCw /> Sync now
			</Button>
			<HeaderMenu
				entries={[
					target &&
						hasFiles && {
							label: "Review before syncing…",
							icon: <ListChecks />,
							onSelect: onReview,
						},
					target && {
						label: "Browse files",
						icon: <FolderOpen />,
						onSelect: () => void navigate({ to: "/files", search: { target: target.id } }),
					},
					hasFiles && {
						label: paused ? "Resume on this device" : "Pause on this device",
						icon: paused ? <Play /> : <Pause />,
						disabled: setAuto.isPending,
						onSelect: () => setAuto.mutate(paused),
					},
					"separator",
					{
						label: "Leave library…",
						icon: <LogOut />,
						destructive: true,
						onSelect: onLeave,
					},
				]}
			/>
		</>
	);
}

function Joined({
	library,
	tab,
	review,
	onGo,
}: {
	library: JoinedLibrary;
	tab: RemoteTab;
	review: SyncDirection | undefined;
	onGo: (tab: RemoteTab, review?: SyncDirection) => void;
}) {
	const [leaving, setLeaving] = useState(false);
	const syncNow = useSyncLibraryNow();
	const needsYou = useRemoteState().kind === "needsYou";
	const phone = usePhoneLayout();
	const leaveDialog = leaving && (
		<LeaveLibraryDialog
			label={library.name}
			onDone={() => setLeaving(false)}
			onCancel={() => setLeaving(false)}
		/>
	);
	if (phone) {
		return (
			<>
				{tab === "history" ? (
					<PhoneHistory />
				) : (
					<PhoneRemote library={library} tab={tab} onLeave={() => setLeaving(true)} />
				)}
				{leaveDialog}
			</>
		);
	}
	return (
		<PlacePage
			label="Remote Library view"
			tab={tab}
			onTab={(next) => onGo(next)}
			// The review fills the well, and its buttons sit on the frame under it.
			className={tab === "sync" ? "flex flex-col" : undefined}
		>
			<PlacePage.Header
				title="Remote Library"
				record={needsYou ? "warn" : "cut"}
				meta={<LibraryMeta library={library} />}
				actions={
					<Actions
						library={library}
						syncNow={syncNow}
						onReview={() => onGo("sync", "both")}
						onLeave={() => setLeaving(true)}
					/>
				}
			/>
			<PageErrors of={[syncNow]} />
			<PlacePage.Tab name="sync" label="Sync" icon={<RefreshCw />}>
				<RemoteSync place={library.place} review={review} onReviewDone={() => onGo("sync")} />
			</PlacePage.Tab>
			<PlacePage.Tab name="members" label="Members" icon={<Users />}>
				<RemoteMembers place={library.place} />
			</PlacePage.Tab>
			<PlacePage.History>
				<RemoteHistory place={library.place} />
			</PlacePage.History>
			<PlacePage.Settings>
				<RemoteSettings library={library} onLeave={() => setLeaving(true)} />
			</PlacePage.Settings>
			{leaveDialog}
		</PlacePage>
	);
}

/** The library this device shares with others, or the two ways into one. */
export function RemoteLibraryPage({
	tab = "sync",
	review,
}: {
	tab?: RemoteTab | undefined;
	/** Opens the review of every change, ticked in this direction. */
	review?: SyncDirection | undefined;
}) {
	const navigate = useNavigate();
	const home = useLibraryHome();
	const targets = useSyncTargets();
	const phone = usePhoneLayout();
	if (home.data === undefined || targets.data === undefined) {
		return (
			<Screen header={<PageHeader title={phone ? PHONE_TITLE[tab] : "Remote Library"} />}>
				<Loaded
					queries={[home, targets]}
					what="the Remote Library"
					phonePlaceholder={<EventsPlaceholder />}
				>
					{() => null}
				</Loaded>
			</Screen>
		);
	}
	const library = joinedLibrary(home.data, targets.data);
	if (library === null) {
		return <NotSetUp />;
	}
	return (
		<Joined
			library={library}
			tab={tab}
			review={review}
			onGo={(nextTab, nextReview) =>
				void navigate({
					to: "/remote",
					search: {
						...(nextTab !== "sync" && { tab: nextTab }),
						...(nextReview && { review: nextReview }),
					},
					// A review is gone back from; a tab is only another view of the page.
					replace: nextReview === undefined,
				})
			}
		/>
	);
}
