import { Radio } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, Page } from "#/components/page.tsx";
import { useDevice } from "#/lib/queries.ts";

/** What works on the music files themselves, and what a device that only streams says in its place. */
const WORK = {
	backups: {
		title: "Backups",
		where: "Backups are made on a computer",
		why: "This device streams its songs, so it has no files to copy. Back up the computer that holds them.",
	},
	files: {
		title: "Files",
		where: "Files are arranged on a computer",
		why: "This device streams its songs, so it has no files to move or rename.",
	},
	import: {
		title: "Import",
		where: "Songs are imported on a computer",
		why: "Once the computer has synced, they show here too.",
	},
	rekordbox: {
		title: "rekordbox XML",
		where: "The rekordbox file is made on a computer",
		why: "It lists song files, and this device streams its songs. A USB drive can be filled from here.",
	},
	tutorial: {
		title: "Getting started",
		where: "The tutorial runs on a computer",
		why: "It is about a folder of music, which this device does not have.",
	},
} as const;

/** A page that needs the songs' files: shown as it is on a computer, and named and explained elsewhere. */
export function ComputerOnly({ work, children }: { work: keyof typeof WORK; children: ReactNode }) {
	const { songs } = useDevice();
	if (songs !== "streamed") {
		return children;
	}
	const { title, where, why } = WORK[work];
	return (
		<Page title={title}>
			<EmptyState icon={<Radio />} title={where}>
				{why}
			</EmptyState>
		</Page>
	);
}
