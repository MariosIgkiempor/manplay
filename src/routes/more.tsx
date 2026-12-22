import { createFileRoute } from "@tanstack/react-router";
import { Archive, Compass, Database, Settings, Usb } from "lucide-react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { Page } from "#/components/page.tsx";
import { PhoneLink } from "#/components/phone/phone-rows.tsx";
import { Group } from "#/components/screen.tsx";
import { useTutorialShown } from "#/components/tutorial-entries.tsx";
import { useDevice } from "#/lib/queries.ts";

export const Route = createFileRoute("/more")({ component: MorePage });

/** The pages without a tab of their own on a phone, grouped as an iPhone's settings are. */
function MorePage() {
	const { songs } = useDevice();
	const files = songs !== "streamed";
	const tutorialShown = useTutorialShown();
	return (
		<Page title="More" record="plain">
			<Group title="Library" titleHidden>
				<PhoneLink to="/metadata" icon={<Database />} label="Metadata" tone="cut" />
				{files && <PhoneLink to="/backups" icon={<Archive />} label="Backups" tone="ok" />}
			</Group>
			<Group title="DJ gear" titleHidden>
				<PhoneLink
					to="/usb"
					icon={<Usb />}
					label={files ? "USB drives" : "USB drive"}
					tone="gear"
				/>
				{files && (
					<PhoneLink
						to="/rekordbox"
						icon={<BrandGlyph brand="rekordbox" />}
						label="rekordbox XML"
						tone="gear"
					/>
				)}
			</Group>
			<Group title="App" titleHidden>
				{tutorialShown && (
					<PhoneLink to="/getting-started" icon={<Compass />} label="Getting started" tone="cut" />
				)}
				<PhoneLink to="/settings" icon={<Settings />} label="Settings" tone="plain" />
			</Group>
		</Page>
	);
}
