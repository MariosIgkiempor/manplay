import { Radio } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState, Page } from "#/components/page.tsx";
import { useDevice } from "#/lib/queries.ts";

/** What works on the music files themselves, and what a device that only streams says in its place. */
const WORK = {
	backups: {
		title: "Backups",
		where: "Backups are made on a computer",
	},
	files: {
		title: "Files",
		where: "Files are arranged on a computer",
	},
	import: {
		title: "Import",
		where: "Songs are imported on a computer",
	},
	perform: {
		title: "Perform",
		where: "Performance mode runs on a computer",
	},
	rekordbox: {
		title: "rekordbox XML",
		where: "The rekordbox file is made on a computer",
	},
	tutorial: {
		title: "Getting started",
		where: "The tutorial runs on a computer or an iPhone",
	},
} as const;

/** What stands in for a page only a computer has. */
export function NotOnThisDevice({ work }: { work: keyof typeof WORK }) {
	const { title, where } = WORK[work];
	return (
		<Page title={title}>
			<EmptyState icon={<Radio />} title={where} />
		</Page>
	);
}

/** A page that needs the songs' files: shown as it is on a computer, and only named elsewhere. */
export function ComputerOnly({ work, children }: { work: keyof typeof WORK; children: ReactNode }) {
	const { songs } = useDevice();
	return songs === "streamed" ? <NotOnThisDevice work={work} /> : children;
}
