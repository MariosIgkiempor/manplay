import { useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FolderOpen } from "lucide-react";
import { useState } from "react";
import {
	type AddedPlace,
	AddPlaceForm,
	PickService,
	PlaceOptionRow,
	SERVICES,
	useForgetAdded,
} from "#/components/add-place.tsx";
import { BrandIcon } from "#/components/brand-icon.tsx";
import { FrameSection } from "#/components/frame.tsx";
import { JoinLibraryDialog } from "#/components/join-library.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { PageHeader } from "#/components/page-header.tsx";
import { PlaceFrame } from "#/components/place-page.tsx";
import { listSyncTargets } from "#/lib/api.ts";
import { PAGE_ART } from "#/lib/page-layout.ts";
import type { ShareIntent } from "#/lib/place-routes.ts";
import type { DestinationService } from "#/lib/places.ts";
import { type LibraryPlace, useDevice, useLibraryHome, useLibraryRoot } from "#/lib/queries.ts";

const WORDS: Record<ShareIntent, { title: string; where: string; about: string }> = {
	start: {
		title: "Start a library",
		where: "Where should the library be kept?",
		about: "Pick somewhere all your devices can reach.",
	},
	join: {
		title: "Join a library",
		where: "Where is the library kept?",
		about: "Pick the folder or bucket your other device uses.",
	},
};

function Heading({ intent, service }: { intent: ShareIntent; service?: DestinationService }) {
	return (
		<PageHeader
			art={service && <BrandIcon brand={SERVICES[service].brand} className={PAGE_ART} />}
			kind={
				<>
					<Link to="/remote" className="hover:text-foreground hover:underline">
						Remote Library
					</Link>
					{service && (
						<>
							<ChevronRight className="size-3.5 shrink-0" />
							<Link
								to="/remote/add"
								search={{ intent }}
								className="hover:text-foreground hover:underline"
							>
								Other places
							</Link>
						</>
					)}
				</>
			}
			title={WORDS[intent].title}
		/>
	);
}

function Pick({ intent, onFolder }: { intent: ShareIntent; onFolder: () => void }) {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const root = useLibraryRoot().data ?? null;
	const { where, about } = WORDS[intent];
	return (
		<PlaceFrame header={<Heading intent={intent} />}>
			<FrameSection title={where} description={about}>
				<PickService
					onPick={(service) => void navigate({ to: "/remote/add", search: { intent, service } })}
				/>
				{songs === "folder" && root !== null && (
					<ul>
						<PlaceOptionRow
							mark={
								<span className="grid size-9 shrink-0 place-items-center rounded-lg bg-primary/15 text-primary [&_svg]:size-4">
									<FolderOpen />
								</span>
							}
							title="Your library folder"
							what="When other computers open this same folder, like a network share"
							onPick={onFolder}
						/>
					</ul>
				)}
			</FrameSection>
		</PlaceFrame>
	);
}

/**
 * Starting or joining a Remote Library: what the user came for is known, so this asks where it is
 * kept, then the folder there, and then shows what is there before anything is written. A folder
 * that comes to nothing is forgotten again.
 */
export function AddRemotePage({
	intent,
	service,
}: {
	intent: ShareIntent;
	service?: DestinationService | undefined;
}) {
	const navigate = useNavigate();
	const queryClient = useQueryClient();
	const home = useLibraryHome().data;
	const forget = useForgetAdded();
	const [asking, setAsking] = useState<{ place: LibraryPlace; added: AddedPlace | null } | null>(
		null,
	);
	const [problem, setProblem] = useState<string | null>(null);

	// A device is in one library at a time. The dialog stays until closed: it may still have
	// something to say after joining.
	if (asking === null && home !== undefined && home.kind !== "none") {
		return <Navigate to="/remote" replace />;
	}

	const onAdded = async (added: AddedPlace) => {
		setProblem(null);
		const now = await queryClient.fetchQuery({
			queryKey: ["sync-targets"],
			queryFn: listSyncTargets,
		});
		const target = now.find((t) => t.id === added.id);
		if (target?.role === "backup") {
			setProblem(
				"That is one of your Backups, which no other device may share. Pick another folder.",
			);
		} else if (target) {
			setAsking({ place: { kind: "target", target }, added });
		}
	};
	return (
		<>
			{service === undefined ? (
				<Pick
					intent={intent}
					onFolder={() => setAsking({ place: { kind: "folder" }, added: null })}
				/>
			) : (
				<PlaceFrame header={<Heading intent={intent} service={service} />}>
					{problem !== null && <ErrorLine>{problem}</ErrorLine>}
					<AddPlaceForm service={service} onAdded={(added) => void onAdded(added)} />
				</PlaceFrame>
			)}
			{asking && (
				<JoinLibraryDialog
					place={asking.place}
					intent={intent}
					onJoined={() => void navigate({ to: "/remote" })}
					onClose={() => {
						if (asking.added) {
							forget(asking.added);
						}
						setAsking(null);
					}}
				/>
			)}
		</>
	);
}
