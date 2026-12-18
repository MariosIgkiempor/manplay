import { FolderOpen } from "lucide-react";
import { KeyFormatPicker, ReplaceEditsSwitch } from "#/components/analysis-settings.tsx";
import { SettingLabel } from "#/components/destination-header.tsx";
import { DeviceNameRow, LibraryNameRow } from "#/components/device-settings.tsx";
import { FieldRow, FrameSection } from "#/components/frame.tsx";
import { ScopeSwitch } from "#/components/item-sharing.tsx";
import { JellyfinSection } from "#/components/jellyfin-section.tsx";
import { ErrorLine, Section } from "#/components/page.tsx";
import { FolderSettings } from "#/components/place-settings.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { StreamingSettings } from "#/components/streaming-settings.tsx";
import { SyncIgnoredList } from "#/components/sync-ignored.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { MoreInfo } from "#/components/ui/facts.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { SyncTarget } from "#/lib/api.ts";
import {
	useAnalysisSettings,
	useDefaultScope,
	useDevice,
	useLibrarySyncStatus,
	useRemoveUnavailableStreamedSongs,
	useSetAnalysisSettings,
	useSetLibraryAuto,
	useStreamedSongs,
	useSyncIgnore,
	useTargetScan,
} from "#/lib/queries.ts";
import { lastSyncText } from "#/lib/remote-library.ts";
import type { JoinedLibrary } from "#/lib/use-remote-library.ts";

/** The scope new tags and playlists get. */
function DefaultScope() {
	const { scope, save } = useDefaultScope();
	return (
		<FieldRow
			label="New tags and playlists"
			description={
				<>
					Where they start <MoreInfo hint="Each one can be switched later from its page header." />
				</>
			}
			align="center"
		>
			<ScopeSwitch
				value={scope.data ?? "shared"}
				disabled={scope.data === undefined || save.isPending}
				onChange={(next) => save.mutate(next)}
			/>
		</FieldRow>
	);
}

/** Key notation and hand edits: the same settings as under BPM & key, where they are the library's too. */
function AnalysisRows() {
	const settings = useAnalysisSettings().data;
	const setSettings = useSetAnalysisSettings();
	if (!settings) {
		return null;
	}
	return (
		<>
			<FieldRow label="Key notation" description="In the files' key tags" align="center">
				<KeyFormatPicker settings={settings} onChange={(next) => setSettings.mutate(next)} />
			</FieldRow>
			<FieldRow
				label="Re-analysis replaces hand edits"
				description="Off: a BPM, key or beat grid set by hand survives re-analysis"
				align="center"
			>
				<ReplaceEditsSwitch settings={settings} onChange={(next) => setSettings.mutate(next)} />
			</FieldRow>
		</>
	);
}

/** Songs and folders no device syncs, once the last read of the library says which. */
function IgnoredFiles({ targetId }: { targetId: number }) {
	const ignored = useTargetScan(targetId).data?.ignored ?? [];
	const ignore = useSyncIgnore();
	return (
		<>
			<FieldRow
				label="Ignored files"
				description={
					ignored.length === 0
						? "None. Ignore a file or folder from its menu in a review."
						: "Never copied here, never deleted there"
				}
			/>
			{ignored.length > 0 && (
				<div className="pt-3 [--diff-inset:1rem]">
					<SyncIgnoredList
						ignored={ignored}
						busy={ignore.isPending}
						onUnignore={(rules) => ignore.mutate({ targetId, rules, ignored: false })}
					/>
				</div>
			)}
		</>
	);
}

/** Pausing: the library and its songs sync on their own otherwise. */
function PauseRow() {
	const { songs } = useDevice();
	const status = useLibrarySyncStatus().data;
	const setAuto = useSetLibraryAuto();
	// A device that streams its songs has nowhere else to keep an edit safe.
	if (songs !== "folder") {
		return null;
	}
	return (
		<FieldRow
			label="Pause on this device"
			description={
				<>
					{lastSyncText(status?.last ?? null)}{" "}
					<MoreInfo hint="Paused: nothing goes out or comes in, songs included, until you press Sync now. Otherwise it all syncs at launch, on return, after edits and every 5 minutes." />
				</>
			}
			align="center"
		>
			<Switch
				label="Pause syncing on this device"
				checked={status?.auto === false}
				disabled={status === undefined || setAuto.isPending}
				onChange={(paused) => setAuto.mutate(!paused)}
			/>
		</FieldRow>
	);
}

/** Where the library is kept, and the Jellyfin server that plays from there. */
function KeptOnTarget({ target }: { target: SyncTarget }) {
	return (
		<>
			<FolderSettings target={target} />
			<JellyfinSection targetId={target.id} />
		</>
	);
}

function KeptInFolder({ root }: { root: string }) {
	return (
		<SettingRows title="Where it is kept">
			<SettingRow
				label={<SettingLabel icon={<FolderOpen />} title={root} hint="Your library folder" />}
			>
				{null}
			</SettingRow>
		</SettingRows>
	);
}

/** The library's settings, the same for every member, then the ones of this device alone. */
export function RemoteSettings({
	library: { home, name, place },
	onLeave,
}: {
	library: JoinedLibrary;
	onLeave: () => void;
}) {
	const target = place?.kind === "target" ? place.target : null;
	return (
		<>
			<FrameSection title={`For everyone in ${name}`} description="A change reaches every member.">
				<LibraryNameRow />
				<DefaultScope />
				<AnalysisRows />
				{target && <IgnoredFiles targetId={target.id} />}
			</FrameSection>
			<Section title="This device" className="space-y-6">
				<FrameSection title="Syncing">
					<DeviceNameRow />
					<PauseRow />
				</FrameSection>
				{target && <StreamingSettings />}
				{target && <KeptOnTarget target={target} />}
				{home.kind === "folder" && <KeptInFolder root={home.root} />}
				<UnavailableSongs />
				<FrameSection>
					<FieldRow
						label={`Leave ${name}`}
						description="This device stops syncing. The files there stay, and so does everything you sent."
						align="center"
					>
						<Button variant="outline" onClick={onLeave}>
							Leave…
						</Button>
					</FieldRow>
				</FrameSection>
			</Section>
		</>
	);
}

/**
 * Songs listed from a library this device left, kept as entries that cannot play (the choice
 * made when leaving): they can be removed here, after a database backup. Nothing without any.
 */
export function UnavailableSongs() {
	const streaming = useStreamedSongs().data;
	const remove = useRemoveUnavailableStreamedSongs();
	const count = streaming && !streaming.playable ? streaming.count : 0;
	if (count === 0) {
		return null;
	}
	return (
		<FrameSection>
			<FieldRow
				label="Songs that cannot play"
				description={`${count === 1 ? "1 song is" : `${count.toLocaleString()} songs are`} listed from a Remote Library this device left. They play again after joining it again.`}
				align="center"
			>
				<div className="space-y-1">
					<ConfirmButton
						variant="outline"
						destructive
						disabled={remove.isPending}
						confirmLabel="Remove them from the library"
						consequence="They leave your library, playlists and tags. The database is backed up first."
						onConfirm={() => remove.mutate()}
					>
						Remove them…
					</ConfirmButton>
					{remove.isError && <ErrorLine>{String(remove.error)}</ErrorLine>}
				</div>
			</FieldRow>
		</FrameSection>
	);
}
