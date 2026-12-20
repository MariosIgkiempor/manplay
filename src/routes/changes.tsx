import { createFileRoute } from "@tanstack/react-router";
import { LibraryChanges } from "#/components/library-changes.tsx";
import { PhoneHistory } from "#/components/remote-library-history.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/changes")({ component: ChangesPage });

function ChangesPage() {
	return usePhoneLayout() ? <PhoneHistory /> : <LibraryChanges />;
}
