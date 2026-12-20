import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { BackupPage } from "#/components/backup-page.tsx";
import { ComputerOnly } from "#/components/computer-only.tsx";
import { targetParamsSchema } from "#/lib/place-routes.ts";

export const Route = createFileRoute("/backups/$targetId")({
	params: {
		parse: (raw) => targetParamsSchema.parse(raw),
		stringify: ({ targetId }) => ({ targetId: String(targetId) }),
	},
	component: BackupRoute,
});

function BackupRoute() {
	const { targetId } = Route.useParams();
	const navigate = useNavigate();
	return (
		<ComputerOnly work="backups">
			<BackupPage
				key={targetId}
				id={targetId}
				onRemoved={() => void navigate({ to: "/backups" })}
			/>
		</ComputerOnly>
	);
}
