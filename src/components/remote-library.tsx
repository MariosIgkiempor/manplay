import { Link, useNavigate } from "@tanstack/react-router";
import {
	Cloud,
	FolderOpen,
	History,
	ListChecks,
	LogOut,
	Pause,
	Play,
	RefreshCw,
	Settings2,
	Users,
} from "lucide-react";
import { useState } from "react";
import { HeaderMenu } from "#/components/header-menu.tsx";
import { LeaveLibraryDialog } from "#/components/join-library.tsx";
import { Loaded } from "#/components/loaded.tsx";
import { EmptyState, ErrorLine } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceFrame } from "#/components/place-page.tsx";
import { SyncedFigure } from "#/components/place-settings.tsx";
import { RemoteHistory } from "#/components/remote-library-history.tsx";
import { RemoteMembers } from "#/components/remote-library-members.tsx";
import { RemoteSettings, UnavailableSongs } from "#/components/remote-library-settings.tsx";
import { RemoteSync } from "#/components/remote-library-sync.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { placeName } from "#/lib/library-place.ts";
import { PAGE_SECTIONS, PAGE_SIDES } from "#/lib/page-layout.ts";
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
import type { SyncDirection } from "#/lib/sync-choices.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { type JoinedLibrary, joinedLibrary } from "#/lib/use-remote-library.ts";

/** A library left behind by a restore, waiting to be joined again. */
function RejoinRow() {
	const rejoin = useRestore().data?.rejoin ?? null;
	if (rejoin === null || rejoin.targetId === null) {
		return null;
	}
	return (
		<SettingRows>
			<SettingRow
				label={`You were in ${rejoin.name ?? "a Remote Library"} before this library was restored.`}
			>
				<Button
					size="sm"
					variant="outline"
					render={<Link to="/backups/$targetId" params={{ targetId: rejoin.targetId }} />}
				>
					Rejoin…
				</Button>
			</SettingRow>
		</SettingRows>
	);
}

/** Not in a Remote Library: what one is, and the two ways into one. */
function NotSetUp() {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const add = (intent: "start" | "join") =>
		void navigate({ to: "/remote/add", search: { intent } });
	return (
		<PlaceFrame header={<PageHeader title="Remote Library" />}>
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
			>
				Songs, playlists, tags and cues are kept in a folder you own, and every device reads and
				changes them. Changes travel on their own.
			</EmptyState>
			<UnavailableSongs />
		</PlaceFrame>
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
	const paused = useLibrarySyncStatus().data?.auto === false;
	const setAuto = useSetLibraryAuto();
	const target = place?.kind === "target" ? place.target : null;
	// A device that streams its songs has no files to review, and nowhere else to keep an edit safe.
	const hasFiles = songs === "folder";
	return (
		<>
			<Button variant="outline" disabled={syncNow.isPending} onClick={() => syncNow.mutate()}>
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
	// The review runs to the page's edges; the other tabs are padded.
	const flush = tab === "sync";
	return (
		<PlaceFrame
			flush={flush}
			header={
				<PageHeader
					title="Remote Library"
					meta={<LibraryMeta library={library} />}
					actions={
						<Actions
							library={library}
							syncNow={syncNow}
							onReview={() => onGo("sync", "both")}
							onLeave={() => setLeaving(true)}
						/>
					}
					tabs={
						<Segmented
							ruled={false}
							value={tab}
							onChange={(next) => onGo(next)}
							label="Remote Library view"
							items={[
								{ value: "sync", label: "Sync", icon: <RefreshCw /> },
								{ value: "members", label: "Members", icon: <Users /> },
								{ value: "history", label: "History", icon: <History /> },
								{ value: "settings", label: "Settings", icon: <Settings2 /> },
							]}
						/>
					}
				/>
			}
		>
			{syncNow.isError && (
				<ErrorLine className={flush ? `py-3 ${PAGE_SIDES}` : undefined}>
					{String(syncNow.error)}
				</ErrorLine>
			)}
			{tab === "sync" && (
				<RemoteSync place={library.place} review={review} onReviewDone={() => onGo("sync")} />
			)}
			{tab === "members" && <RemoteMembers place={library.place} />}
			{tab === "history" && <RemoteHistory place={library.place} />}
			{tab === "settings" && <RemoteSettings library={library} onLeave={() => setLeaving(true)} />}
			{leaving && (
				<LeaveLibraryDialog
					label={library.name}
					onDone={() => setLeaving(false)}
					onCancel={() => setLeaving(false)}
				/>
			)}
		</PlaceFrame>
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
	if (home.data === undefined || targets.data === undefined) {
		return (
			<PlaceFrame header={<PageHeader title="Remote Library" />}>
				<div className={PAGE_SECTIONS}>
					<Loaded queries={[home, targets]} what="the Remote Library">
						{() => null}
					</Loaded>
				</div>
			</PlaceFrame>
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
