import { createFileRoute, Navigate } from "@tanstack/react-router";
import { PhoneSmartFolder } from "#/components/phone/phone-smart.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/smart/folder/$")({ component: SmartFolderPage });

/** A folder of smart playlists, on a page of its own where there is no sidebar to open it in. */
function SmartFolderPage() {
	const { _splat } = Route.useParams();
	return usePhoneLayout() ? (
		<PhoneSmartFolder foldKey={_splat ?? ""} />
	) : (
		<Navigate to="/" replace />
	);
}
