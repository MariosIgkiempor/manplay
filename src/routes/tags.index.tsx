import { createFileRoute, Navigate } from "@tanstack/react-router";
import { PhoneTags } from "#/components/phone/phone-tags.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

export const Route = createFileRoute("/tags/")({ component: TagsPage });

/** Every tag, on a page of its own where there is no sidebar to list them. */
function TagsPage() {
	return usePhoneLayout() ? <PhoneTags /> : <Navigate to="/" replace />;
}
