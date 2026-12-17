import { createFileRoute } from "@tanstack/react-router";
import { Database, Settings, Upload, Usb } from "lucide-react";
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
					<PhoneLink to="/export/usb" icon={<Usb />} label="USB drive" />
				) : (
					<PhoneLink to="/export" icon={<Upload />} label="Export" />
				)}
				<PhoneLink to="/settings" icon={<Settings />} label="Settings" />
			</PhoneRows>
		</Page>
	);
}
