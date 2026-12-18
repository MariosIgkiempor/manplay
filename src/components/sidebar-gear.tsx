import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, Eject, FolderOpen, Loader2, Trash2, Usb } from "lucide-react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { RowMenu } from "#/components/menu.tsx";
import { GroupHeading, SectionLabel } from "#/components/sidebar-parts.tsx";
import {
	HOVER_END,
	ICON_BUTTON,
	pageRow,
	rowBase,
	rowClass,
	useRowMatch,
} from "#/components/sidebar-row.ts";
import { ChildRow } from "#/components/sidebar-sync.tsx";
import { type UsbDrive, usbEject, usbReveal } from "#/lib/api.ts";
import { formatBytes } from "#/lib/format.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { FILE_MANAGER } from "#/lib/platform.ts";
import { type GroupRows, groupRows, rowsShown } from "#/lib/sidebar-hold.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { useStoredFlag } from "#/lib/use-pane-width.ts";
import { useRekordbox } from "#/lib/use-rekordbox.ts";
import { useUsbDrives } from "#/lib/use-usb.ts";
import { cn } from "#/lib/utils.ts";

/**
 * Ejects a drive. Once it is gone its page, if open, gives way to the list of drives; the drive is
 * taken out of that list first, so the list does not open it again as the only one left.
 */
function useEjectDrive(drive: UsbDrive) {
	const queryClient = useQueryClient();
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const onItsPage = Boolean(matchRoute({ to: "/usb", search: { mount: drive.mount } }));
	return useMutation({
		mutationFn: () => usbEject(drive.mount),
		onSuccess: async () => {
			queryClient.setQueryData<UsbDrive[]>(["usb-drives"], (drives) =>
				drives?.filter((d) => d.mount !== drive.mount),
			);
			if (onItsPage) {
				await navigate({ to: "/usb" });
			}
			await queryClient.invalidateQueries({ queryKey: ["usb-drives"] });
		},
	});
}

/** Ejects a drive, shown over its free space while the row is hovered. */
function EjectButton({
	drive,
	eject,
}: {
	drive: UsbDrive;
	eject: ReturnType<typeof useEjectDrive>;
}) {
	const failed = eject.isError ? `Could not eject: ${String(eject.error)}` : null;
	return (
		<button
			type="button"
			aria-label={failed ?? `Eject ${drive.name}`}
			data-hint={failed ?? "Eject"}
			disabled={eject.isPending}
			{...tourTarget("usb-eject")}
			onClick={() => eject.mutate()}
			className={cn(
				ICON_BUTTON,
				"size-5",
				HOVER_END,
				failed && "text-destructive opacity-100",
				eject.isPending && "opacity-100",
			)}
		>
			{eject.isPending ? (
				<Loader2 className="animate-spin motion-reduce:animate-none" />
			) : (
				<Eject />
			)}
		</button>
	);
}

function DriveItem({ drive }: { drive: UsbDrive }) {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const eject = useEjectDrive(drive);
	const reveal = useMutation({ mutationFn: () => usbReveal(drive.mount) });
	const open = () => void navigate({ to: "/usb", search: { mount: drive.mount } });
	return (
		<RowMenu
			label={drive.name}
			items={[
				{ label: "Open", icon: <ArrowRight />, onSelect: open },
				{
					label: `Show in ${FILE_MANAGER}`,
					icon: <FolderOpen />,
					onSelect: () => reveal.mutate(),
				},
				"separator",
				{
					label: "Eject",
					icon: <Eject />,
					disabled: eject.isPending,
					onSelect: () => eject.mutate(),
				},
			]}
		>
			<ChildRow
				brand="usb"
				label={drive.name}
				title={`${drive.name}, ${formatBytes(drive.freeBytes)} free`}
				active={Boolean(matchRoute({ to: "/usb", search: { mount: drive.mount } }))}
				trailing={formatBytes(drive.freeBytes)}
				hoverAction={<EjectButton drive={drive} eject={eject} />}
				tour="usb-drive"
				onOpen={open}
			/>
		</RowMenu>
	);
}

function DriveItems({ drives, rows }: { drives: readonly UsbDrive[]; rows: GroupRows }) {
	const matchRoute = useRowMatch();
	return (
		<>
			{rowsShown(rows, drives, (d) =>
				Boolean(matchRoute({ to: "/usb", search: { mount: d.mount } })),
			).map((d) => (
				<DriveItem key={d.mount} drive={d} />
			))}
		</>
	);
}

/** The rekordbox file: opens its page, which sets it up the first time. */
function RekordboxRow() {
	const navigate = useNavigate();
	const matchRoute = useRowMatch();
	const { status, choose, stop } = useRekordbox();
	const path = status.data?.path ?? null;
	const label = "rekordbox XML";
	return (
		<RowMenu
			label={label}
			items={[
				{
					label: "Open",
					icon: <ArrowRight />,
					onSelect: () => void navigate({ to: "/rekordbox" }),
				},
				{
					label: path === null ? "Choose location…" : "Change location…",
					icon: <FolderOpen />,
					disabled: choose.isPending,
					onSelect: () => choose.mutate(),
				},
				...(path === null
					? []
					: [
							"separator" as const,
							{
								label: "Stop exporting",
								icon: <Trash2 />,
								destructive: true,
								disabled: stop.isPending,
								onSelect: () => stop.mutate(),
							},
						]),
			]}
		>
			<div className={rowClass(Boolean(matchRoute({ to: "/rekordbox" })))}>
				<Link
					to="/rekordbox"
					data-hint={path ?? undefined}
					{...pageRow(label)}
					className={cn(rowBase, "text-left outline-none")}
				>
					<span className="[&_svg]:size-4">
						<BrandGlyph brand="rekordbox" />
					</span>
					<span className="truncate">{label}</span>
				</Link>
			</div>
		</RowMenu>
	);
}

/**
 * DJ gear: USB drives for the booth's players, with each drive plugged in folded under them, and
 * the rekordbox XML file. Both are written when Export is pressed, never on their own.
 */
export function SidebarGear() {
	const [usbClosed, setUsbClosed] = useStoredFlag("manplay.sidebar.usbClosed");
	const matchRoute = useRowMatch();
	const drives = useUsbDrives().data ?? [];
	const onDrivePage = drives.some((d) =>
		Boolean(matchRoute({ to: "/usb", search: { mount: d.mount } })),
	);
	const usbRows = groupRows(!usbClosed, onDrivePage);
	return (
		<section {...LIST_GROUP} className="mt-4 space-y-0.5">
			<SectionLabel>DJ gear</SectionLabel>
			<GroupHeading
				to="/usb"
				active={Boolean(matchRoute({ to: "/usb" })) && !onDrivePage}
				label="USB drives"
				icon={<Usb />}
				open={!usbClosed}
				shown={usbRows !== "none"}
				onToggle={() => setUsbClosed(!usbClosed)}
			/>
			<DriveItems drives={drives} rows={usbRows} />
			<RekordboxRow />
		</section>
	);
}
