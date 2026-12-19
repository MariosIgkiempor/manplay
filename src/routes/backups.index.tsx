import { createFileRoute } from "@tanstack/react-router";
import { BackupsPage } from "#/components/backups.tsx";

export const Route = createFileRoute("/backups/")({ component: BackupsPage });
