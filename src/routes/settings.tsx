import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { AudioWaveform, Globe, Info, Keyboard, Library, Palette, Smartphone } from "lucide-react";
import { type ReactNode, useLayoutEffect, useRef } from "react";
import { AnalysisSettings } from "#/components/analysis-settings.tsx";
import { AppUpdate, AppVersion } from "#/components/app-update.tsx";
import { AppearanceSettings } from "#/components/appearance-settings.tsx";
import { LibrarySettings } from "#/components/library-settings.tsx";
import { LookupSettings } from "#/components/lookup-settings.tsx";
import { Page } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PhoneLink } from "#/components/phone/phone-rows.tsx";
import { RemoteLibraryLink } from "#/components/remote-library-link.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { ShortcutSettings } from "#/components/shortcut-settings.tsx";
import { Stat, StatusBar } from "#/components/status-bar.tsx";
import { TutorialSetting } from "#/components/tutorial-entries.tsx";
import { Segmented } from "#/components/view-toggle.tsx";
import { useListMotion } from "#/lib/list-motion.ts";
import { useDevice, useDeviceName, useTracks } from "#/lib/queries.ts";
import { parseSettingsSection, type SettingsSection } from "#/lib/settings-sections.ts";
import { THEME_LABELS } from "#/lib/theme.ts";
import { useAppVersion } from "#/lib/updater.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useThemeChoice } from "#/lib/use-theme.ts";

export const Route = createFileRoute("/settings")({
	// `?section=shortcuts` opens that tab; anything else opens Library, or on a phone the list of them.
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
] as const satisfies readonly { value: SettingsSection; label: string; icon: ReactNode }[];

/** The sections there are on this device: no shortcuts without a keyboard of its own. */
function useSections(): readonly (typeof TABS)[number][] {
	const { songs } = useDevice();
	return songs === "streamed" ? TABS.filter((tab) => tab.value !== "shortcuts") : TABS;
}

function SettingsPage() {
	return usePhoneLayout() ? <PhoneSettings /> : <TabbedSettings />;
}

function SectionBody({ section }: { section: SettingsSection }) {
	const { songs, updatesItself } = useDevice();
	switch (section) {
		case "library":
			return (
				<>
					{songs === "folder" && <LibrarySettings />}
					<RemoteLibraryLink />
				</>
			);
		case "analysis":
			return <AnalysisSettings />;
		case "lookup":
			return <LookupSettings />;
		case "appearance":
			return <AppearanceSettings />;
		case "shortcuts":
			return <ShortcutSettings />;
		case "about":
			return (
				<>
					{updatesItself ? <AppUpdate /> : <AppVersion />}
					{songs === "folder" && <TutorialSetting />}
				</>
			);
	}
}

/** On a phone, as in an iPhone's own Settings: a list of the sections, each a page of its own. */
function PhoneSettings() {
	const { section } = Route.useSearch();
	const moveRows = useListMotion();
	const top = useRef<HTMLDivElement>(null);
	// Another section is another page, though its address differs only in what it asks for.
	// biome-ignore lint/correctness/useExhaustiveDependencies: each section starts at its top
	useLayoutEffect(() => {
		top.current?.closest("[data-phone-scroller]")?.scrollTo({ top: 0 });
	}, [section]);
	const tab = TABS.find(({ value }) => value === section);
	return (
		<div ref={top} key={section} className="contents">
			{tab === undefined ? (
				<SectionList />
			) : (
				<Page title={tab.value === "library" ? "This device" : tab.label} record="plain">
					<div ref={moveRows}>
						<SectionBody section={tab.value} />
					</div>
				</Page>
			)}
		</div>
	);
}

function SectionList() {
	const deviceName = useDeviceName().name.data;
	const theme = THEME_LABELS[useThemeChoice()];
	const version = useAppVersion().data;
	const row = (section: SettingsSection) => ({ to: "/settings", search: { section } }) as const;
	return (
		<Page title="Settings" record="plain">
			<Group>
				<PhoneLink
					{...row("library")}
					icon={<Smartphone />}
					label="This device"
					trailing={deviceName}
					tone="plain"
				/>
			</Group>
			<Group>
				<PhoneLink {...row("analysis")} icon={<AudioWaveform />} label="BPM & key" tone="cut" />
				<PhoneLink {...row("lookup")} icon={<Globe />} label="Tag lookup" tone="ok" />
				<PhoneLink
					{...row("appearance")}
					icon={<Palette />}
					label="Appearance"
					trailing={theme}
					tone="gear"
				/>
			</Group>
			<Group>
				<PhoneLink
					{...row("about")}
					icon={<Info />}
					label="About"
					trailing={version}
					tone="plain"
				/>
			</Group>
		</Page>
	);
}

function TabbedSettings() {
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
				<SectionBody section={section} />
			</div>
			<StatusBar>{tracks.data && <Stat label="Songs" value={tracks.data.length} />}</StatusBar>
		</Screen>
	);
}
