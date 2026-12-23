import { useQueryClient } from "@tanstack/react-query";
import { Link, Navigate, useNavigate } from "@tanstack/react-router";
import { FolderOpen } from "lucide-react";
import { useState } from "react";
import {
	type AddedPlace,
	AddPlaceForm,
	PickService,
	useForgetAdded,
} from "#/components/add-place.tsx";
import { AddPlaceHeading } from "#/components/add-place-heading.tsx";
import { JoinLibraryDialog } from "#/components/join-library.tsx";
import { PageErrors } from "#/components/mutation-errors.tsx";
import { OptionRow } from "#/components/option-row.tsx";
import { Group, Screen } from "#/components/screen.tsx";
import { listSyncTargets } from "#/lib/api.ts";
import type { ShareIntent } from "#/lib/place-routes.ts";
import type { DestinationService } from "#/lib/places.ts";
import { type LibraryPlace, useDevice, useLibraryHome, useLibraryRoot } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

const WORDS: Record<ShareIntent, { title: string; where: string }> = {
	start: {
		title: "Start a library",
		where: "Where can all your devices reach it?",
	},
	join: {
		title: "Join a library",
		where: "Where does your other device keep it?",
	},
};

function Heading({ intent, service }: { intent: ShareIntent; service?: DestinationService }) {
	return (
		<AddPlaceHeading
			crumb={
				<Link to="/remote" className="hover:text-foreground hover:underline">
					Remote Library
				</Link>
			}
			service={service}
			title={WORDS[intent].title}
		/>
	);
}

function Pick({
	intent,
	easeIn,
	onFolder,
}: {
	intent: ShareIntent;
	easeIn: string | undefined;
	onFolder: () => void;
}) {
	const navigate = useNavigate();
	const { songs } = useDevice();
	const root = useLibraryRoot().data ?? null;
	const { where } = WORDS[intent];
	return (
		<Screen header={<Heading intent={intent} />}>
			<div className={cn("contents", easeIn)}>
				<Group title={where}>
					<PickService
						onPick={(service) => void navigate({ to: "/remote/add", search: { intent, service } })}
					/>
					{songs === "folder" && root !== null && (
						<ul>
							<li>
								<OptionRow onClick={onFolder}>
									<OptionRow.Mark>
										<FolderOpen />
									</OptionRow.Mark>
									<OptionRow.Text title="Your library folder">
										If other computers open this same folder, like a network share
									</OptionRow.Text>
									<OptionRow.Chevron />
								</OptionRow>
							</li>
						</ul>
					)}
				</Group>
			</div>
		</Screen>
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
	easeIn,
}: {
	intent: ShareIntent;
	service?: DestinationService | undefined;
	/** What eases this step in for the one before it. */
	easeIn: string | undefined;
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
					easeIn={easeIn}
					onFolder={() => setAsking({ place: { kind: "folder" }, added: null })}
				/>
			) : (
				<Screen header={<Heading intent={intent} service={service} />}>
					<PageErrors of={[problem]} />
					<div className={cn("contents", easeIn)}>
						<AddPlaceForm service={service} onAdded={(added) => void onAdded(added)} />
					</div>
				</Screen>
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
