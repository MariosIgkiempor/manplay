import { createFileRoute } from "@tanstack/react-router";
import { Archive, Database, Settings, Usb } from "lucide-react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { Page } from "#/components/page.tsx";
import { PhoneLink, PhoneRows } from "#/components/phone/phone-rows.tsx";
import { useDevice } from "#/lib/queries.ts";

export const Route = createFileRoute("/more")({ component: MorePage });

/** The pages without a tab of their own on a phone. */
function MorePage() {
	const { songs } = useDevice();
	return (
		<Page title="More">
			<PhoneRows>
				<PhoneLink to="/metadata" icon={<Database />} label="Metadata" />
				{songs === "streamed" ? (
					<PhoneLink to="/usb" icon={<Usb />} label="USB drive" />
				) : (
					<>
						<PhoneLink to="/backups" icon={<Archive />} label="Backups" />
						<PhoneLink to="/usb" icon={<Usb />} label="USB drives" />
						<PhoneLink
							to="/rekordbox"
							icon={<BrandGlyph brand="rekordbox" />}
							label="rekordbox XML"
						/>
					</>
				)}
				<PhoneLink to="/settings" icon={<Settings />} label="Settings" />
			</PhoneRows>
		</Page>
	);
}
