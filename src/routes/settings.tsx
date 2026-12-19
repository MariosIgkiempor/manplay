import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AudioWaveform, Globe, Info, Keyboard, Library, Palette } from "lucide-react";
import { AnalysisSettings } from "#/components/analysis-settings.tsx";
import { AppUpdate, AppVersion } from "#/components/app-update.tsx";
import { AppearanceSettings } from "#/components/appearance-settings.tsx";
import { LibrarySettings } from "#/components/library-settings.tsx";
import { LookupSettings } from "#/components/lookup-settings.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { RemoteLibraryLink } from "#/components/remote-library-link.tsx";
import { Screen } from "#/components/screen.tsx";
import { ShortcutSettings } from "#/components/shortcut-settings.tsx";
import { Stat, StatusBar } from "#/components/status-bar.tsx";
import { TutorialSetting } from "#/components/tutorial-entries.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { useDevice, useDeviceName, useTracks } from "#/lib/queries.ts";
import { parseSettingsSection, type SettingsSection } from "#/lib/settings-sections.ts";

export const Route = createFileRoute("/settings")({
	// `?section=shortcuts` opens that tab; anything else opens Library.
	validateSearch: (search: { section?: unknown }): { section?: SettingsSection } => {
		const section = parseSettingsSection(search.section);
		return section ? { section } : {};
	},
	component: SettingsPage,
});

const TABS = [
	{ value: "library", label: "Library", icon: <Library /> },
	{ value: "analysis", label: "BPM & key", icon: <AudioWaveform /> },
	{ value: "lookup", label: "Tag lookup", icon: <Globe /> },
	{ value: "appearance", label: "Appearance", icon: <Palette /> },
	{ value: "shortcuts", label: "Shortcuts", icon: <Keyboard /> },
	{ value: "about", label: "About", icon: <Info /> },
] as const satisfies readonly { value: SettingsSection; label: string; icon: React.ReactNode }[];

/** The sections there are on this device: no shortcuts without a keyboard of its own. */
function useSections(): readonly (typeof TABS)[number][] {
	const { songs } = useDevice();
	return songs === "streamed" ? TABS.filter((tab) => tab.value !== "shortcuts") : TABS;
}

function SettingsPage() {
	const { songs, updatesItself } = useDevice();
	const tabs = useSections();
	const tracks = useTracks();
	const deviceName = useDeviceName().name.data;
	const section = Route.useSearch().section ?? "library";
	const navigate = useNavigate({ from: "/settings" });
	// Rows and lists that come and go (failures, keys) slide the others.
	const moveRows = useListMotion();
	return (
		<Screen
			header={
				<PageHeader
					title="Settings"
					meta={deviceName && <span>{deviceName}</span>}
					record="plain"
					tabs={
						<Segmented
							ruled={false}
							value={section}
							onChange={(next) => void navigate({ search: { section: next }, replace: true })}
							label="Settings section"
							items={tabs}
							compact
						/>
					}
				/>
			}
		>
			{/* A new tab is a new page, so it draws as it is instead of sliding out of the last. */}
			<div key={section} ref={moveRows}>
				{section === "library" && (
					<>
						{songs === "folder" && <LibrarySettings />}
						<RemoteLibraryLink />
					</>
				)}
				{section === "analysis" && <AnalysisSettings />}
				{section === "lookup" && <LookupSettings />}
				{section === "appearance" && <AppearanceSettings />}
				{section === "shortcuts" && <ShortcutSettings />}
				{section === "about" && (
					<>
						{updatesItself ? <AppUpdate /> : <AppVersion />}
						{songs === "folder" && <TutorialSetting />}
					</>
				)}
			</div>
			<StatusBar>{tracks.data && <Stat label="Songs" value={tracks.data.length} />}</StatusBar>
		</Screen>
	);
}
