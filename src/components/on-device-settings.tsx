import { useNavigate } from "@tanstack/react-router";
import { CloudUpload } from "lucide-react";
import { useMemo } from "react";
import { ErrorLine } from "#/components/page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import type { StreamOnlyReport } from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import { onDevice } from "#/lib/on-device.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { useDevice, useStreamOnly, useTracks } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const songCount = (n: number): string => (n === 1 ? "1 song" : `${n.toLocaleString()} songs`);

/** What Stream all only did, in one line. */
function streamOnlyLine({ streamed, keptByPlaylist, notOnDestination }: StreamOnlyReport) {
	return [
		`${songCount(streamed)} stream${streamed === 1 ? "s" : ""} now.`,
		keptByPlaylist > 0 && `${keptByPlaylist.toLocaleString()} stay: a playlist you keep has them.`,
		notOnDestination > 0 &&
			`${notOnDestination.toLocaleString()} stay: the Remote Library does not have them yet.`,
	]
		.filter(Boolean)
		.join(" ");
}

/**
 * The Remote Library's songs that play from a file on this device, and the room they take. On a
 * phone, where every song can stream, they can all go back to streaming at once; on a computer
 * every song of the library folder counts, so one press would empty it, and songs go back by
 * choosing them in the list.
 */
export function OnDeviceSettings() {
	const device = useDevice();
	const tracks = useTracks().data;
	const here = useMemo(() => onDevice(tracks ?? [], device.songs), [tracks, device.songs]);
	const navigate = useNavigate();
	const streamOnly = useStreamOnly();
	const count = here.ids.size;
	const phone = device.songs === "streamed";
	const keepMore = phone
		? "press and hold a song and choose Keep on this device"
		: "right-click a song or playlist and choose Keep on this device";
	return (
		<Group title="On this device">
			<FieldRow
				align="center"
				label={
					count === 0 ? "No songs kept here" : `${songCount(count)} · ${formatBytes(here.bytes)}`
				}
				description={
					count === 0
						? `Keep songs to play them without the Remote Library: ${keepMore}.`
						: `They play without the Remote Library. To keep more, ${keepMore}.`
				}
			>
				<Button
					variant="outline"
					size="sm"
					disabled={count === 0}
					onClick={() => void navigate({ to: "/", search: { songs: "onDevice" } })}
				>
					Show
				</Button>
			</FieldRow>
			{phone && (
				<FieldRow
					align="center"
					label="Make room"
					description={
						streamOnly.data
							? streamOnlyLine(streamOnly.data)
							: "Frees the room they take. Songs of a playlist you keep stay."
					}
				>
					<ConfirmButton
						variant="outline"
						size="sm"
						destructive
						disabled={count === 0 || streamOnly.isPending}
						confirmLabel={`Stream ${songCount(count)} only`}
						consequence="Their files leave this phone. The songs stay in the library and play from the Remote Library. Songs of a playlist you keep stay."
						onConfirm={() => streamOnly.mutate([...here.ids])}
					>
						<CloudUpload />
						Stream all only
					</ConfirmButton>
				</FieldRow>
			)}
			{streamOnly.isError && (
				<ErrorLine className={cn(PAGE_SIDES, "py-3")}>{String(streamOnly.error)}</ErrorLine>
			)}
		</Group>
	);
}
