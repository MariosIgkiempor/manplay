import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ChevronRight, Music } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { AddR2, AddTailscale } from "#/components/add-destination.tsx";
import { type Brand, BrandIcon } from "#/components/brand-icon.tsx";
import { EmptyState, ErrorLine, ErrorState, LoadingLine } from "#/components/page.tsx";
import { Button } from "#/components/ui/button.tsx";
import { libsyncInspect, openInApp, type SyncTarget, targetName } from "#/lib/api.ts";
import { timeAgo } from "#/lib/format.ts";
import { ROWS, WELL } from "#/lib/page-layout.ts";
import { LIBRARY_INSPECT_KEY, useJoinLibrary, useSyncTargets } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

type Service = "tailscale" | "r2";

const SERVICES: readonly { id: Service; brand: Brand; title: string; what: string }[] = [
	{
		id: "tailscale",
		brand: "tailscale",
		title: "Tailscale folder",
		what: "A folder shared from one of your machines",
	},
	{ id: "r2", brand: "cloudflare", title: "Cloudflare R2", what: "A bucket, or a folder in one" },
];

const TAILSCALE_APP = "tailscale://";
const TAILSCALE_STORE = "https://apps.apple.com/app/tailscale/id1470499037";

function OpenTailscale() {
	const open = useMutation({
		mutationFn: async () => {
			if (!(await openInApp(TAILSCALE_APP))) {
				await openInApp(TAILSCALE_STORE);
			}
		},
	});
	return (
		<div className={cn(WELL, "space-y-2 p-3 text-sm")}>
			<p>Tailscale has to be connected on this phone.</p>
			<Button size="sm" variant="outline" onClick={() => open.mutate()}>
				Open Tailscale
			</Button>
			{open.isError && <ErrorLine>{String(open.error)}</ErrorLine>}
		</div>
	);
}

function Step({
	title,
	onBack,
	children,
}: {
	title: string;
	onBack?: () => void;
	children: ReactNode;
}) {
	return (
		<main className="space-y-5 px-5 pt-6 pb-10">
			{onBack && (
				<Button variant="ghost" className="-ml-2.5 h-9 text-primary" onClick={onBack}>
					<ArrowLeft /> Back
				</Button>
			)}
			<h1 className="font-semibold text-2xl tracking-tight">{title}</h1>
			{children}
		</main>
	);
}

/** Who is in the library at the chosen place, and the button that joins it. */
function Join({ target, onBack }: { target: SyncTarget; onBack: () => void }) {
	const join = useJoinLibrary();
	const found = useQuery({
		queryKey: [...LIBRARY_INSPECT_KEY, target.id],
		queryFn: () => libsyncInspect(target.id),
		retry: false,
	});
	if (found.isPending) {
		return (
			<Step title={targetName(target)} onBack={onBack}>
				<LoadingLine>Looking for your library…</LoadingLine>
			</Step>
		);
	}
	if (found.isError) {
		return (
			<Step title={targetName(target)} onBack={onBack}>
				<ErrorState error={String(found.error)} onRetry={() => void found.refetch()} />
			</Step>
		);
	}
	if (found.data === null) {
		return (
			<Step title="No library here" onBack={onBack}>
				<EmptyState
					icon={<Music />}
					title="Share your library from a computer first"
					action={<Button onClick={() => void found.refetch()}>Look again</Button>}
				>
					In dubpl8 on the computer, open Remote Library and press Start a library. Choose this same
					folder.
				</EmptyState>
			</Step>
		);
	}
	const library = found.data;
	return (
		<Step title={library.name} onBack={onBack}>
			<ul className={ROWS} aria-label="Who is in this library">
				{library.members.map((member) => (
					<li
						key={`${member.name}-${member.lastSeen}`}
						className="flex justify-between gap-3 px-4 py-3 text-sm"
					>
						<span className="truncate">{member.name}</span>
						<span className="shrink-0 text-muted-foreground">{timeAgo(member.lastSeen)}</span>
					</li>
				))}
			</ul>
			<Button
				className="h-11 w-full text-base"
				disabled={join.isPending}
				onClick={() => join.mutate({ place: { kind: "target", target }, choice: "merge" })}
			>
				{join.isPending ? "Joining…" : "Join this library"}
			</Button>
			{join.isError && <ErrorLine>{String(join.error)}</ErrorLine>}
			<p className="text-muted-foreground text-sm">
				Songs stream from there. What you change here reaches your other devices on its own.
			</p>
		</Step>
	);
}

function Pick({ onPick }: { onPick: (service: Service) => void }) {
	return (
		<Step title="Where is your library?">
			<ul className={ROWS}>
				{SERVICES.map((service) => (
					<li key={service.id}>
						<button
							type="button"
							onClick={() => onPick(service.id)}
							className="flex w-full items-center gap-3 px-4 py-4 text-left outline-none focus-visible:bg-muted/40"
						>
							<BrandIcon brand={service.brand} className="size-9" />
							<span className="min-w-0 flex-1">
								<span className="block font-medium">{service.title}</span>
								<span className="block text-muted-foreground text-sm">{service.what}</span>
							</span>
							<ChevronRight className="size-4 shrink-0 text-muted-foreground" />
						</button>
					</li>
				))}
			</ul>
		</Step>
	);
}

/**
 * The first run on a device without a library folder: where the shared library is, then who is in
 * it, then Join. Such a device never starts a library.
 */
export function PhoneSetup() {
	const queryClient = useQueryClient();
	const targets = useSyncTargets().data;
	const [service, setService] = useState<Service | null>(null);
	const [chosen, setChosen] = useState<number | null>(null);
	// Set up before but never joined (the app was closed in between): go on from there.
	const [resumed, setResumed] = useState(false);
	useEffect(() => {
		const last = targets?.at(-1);
		if (!resumed && targets !== undefined) {
			setResumed(true);
			if (last) {
				setChosen(last.id);
			}
		}
	}, [targets, resumed]);
	const target = targets?.find((t) => t.id === chosen);
	if (targets === undefined) {
		return null;
	}
	if (target) {
		return <Join target={target} onBack={() => setChosen(null)} />;
	}
	if (service === null) {
		return <Pick onPick={setService} />;
	}
	const added = async (id: number) => {
		await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
		setChosen(id);
	};
	return (
		<Step
			title={service === "tailscale" ? "Pick the folder" : "Your R2 bucket"}
			onBack={() => setService(null)}
		>
			{service === "tailscale" && <OpenTailscale />}
			{/* The form's groups run to the screen's edges, past the step's sides. */}
			<div className="-mx-5">
				{service === "tailscale" ? (
					<AddTailscale onAdded={(id) => void added(id)} />
				) : (
					<AddR2 onAdded={(id) => void added(id)} />
				)}
			</div>
		</Step>
	);
}
