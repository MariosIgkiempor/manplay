import { useQuery } from "@tanstack/react-query";
import { ChevronRight, Folder } from "lucide-react";
import { ErrorLine } from "#/components/page.tsx";
import { Fact, Facts, UiPath } from "#/components/ui/facts.tsx";
import { driveList } from "#/lib/api.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";

interface BrowserProps {
	tailnet: string;
	machine: string;
	path: string[];
	setPath: (p: string[]) => void;
}

const EMPTY_ROOT_SAID =
	"No shared folders. On that machine, share one in Tailscale → Settings → Taildrive, and make sure your ACLs allow Taildrive access.";

const EMPTY_ROOT = (
	<Facts label={EMPTY_ROOT_SAID}>
		<span>No shared folders. Share one on that machine:</span>
		<UiPath parts={["Tailscale", "Settings", "Taildrive"]} />
		<Fact tone="warn">ACLs must allow Taildrive</Fact>
	</Facts>
);

export function FolderBrowser({ tailnet, machine, path, setPath }: BrowserProps) {
	const entries = useQuery({
		queryKey: ["drive", tailnet, machine, path],
		queryFn: () => driveList(tailnet, machine, path),
	});
	const dirs = entries.data?.filter((e) => e.isDir) ?? [];

	return (
		<div className="space-y-3">
			<div className="flex items-center justify-between gap-2">
				<nav className="flex flex-wrap items-center gap-1 text-sm">
					<button
						type="button"
						className="touch-target font-medium hover:underline"
						onClick={() => setPath([])}
					>
						{machine}
					</button>
					{path.map((seg, i) => (
						<span key={path.slice(0, i + 1).join("/")} className="flex items-center gap-1">
							<ChevronRight className="size-3 text-muted-foreground" />
							<button
								type="button"
								className="touch-target hover:underline"
								onClick={() => setPath(path.slice(0, i + 1))}
							>
								{seg}
							</button>
						</span>
					))}
				</nav>
			</div>
			{entries.isError && <ErrorLine>{String(entries.error)}</ErrorLine>}
			<ul className="grid gap-1 sm:grid-cols-2">
				{dirs.map((e) => (
					<li key={e.name}>
						<button
							type="button"
							className="flex pointer-coarse:min-h-11 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted"
							onClick={() => setPath([...path, e.name])}
							{...tourTarget("tailscale-folder")}
						>
							<Folder className="size-4 text-muted-foreground" />
							<span className="min-w-0 flex-1 truncate">{e.name}</span>
							<ChevronRight
								aria-hidden="true"
								className="hidden size-4 shrink-0 text-muted-foreground pointer-coarse:block"
							/>
						</button>
					</li>
				))}
			</ul>
			{entries.isSuccess && dirs.length === 0 && (
				<p className="text-muted-foreground text-sm">
					{path.length === 0 ? EMPTY_ROOT : "No subfolders here."}
				</p>
			)}
		</div>
	);
}
