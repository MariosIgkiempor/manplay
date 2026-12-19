import { Monitor } from "lucide-react";
import { useInspect } from "#/components/join-library.tsx";
import { ListPlaceholder, Loaded } from "#/components/loaded.tsx";
import { EmptyState } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { timeAgo } from "#/lib/format.ts";
import { placeName } from "#/lib/library-place.ts";
import { LIST_GROUP } from "#/lib/list-motion.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import type { LibraryPlace } from "#/lib/queries.ts";
import { cn } from "#/lib/utils.ts";

/** Every device that reads and changes the library, read from where it is kept. */
export function RemoteMembers({ place }: { place: LibraryPlace | null }) {
	return place === null ? <Unreachable /> : <MemberList place={place} />;
}

function MemberList({ place }: { place: LibraryPlace }) {
	const found = useInspect(place, { staleTime: 60_000 });
	return (
		<Loaded
			queries={[found]}
			what="the members"
			placeholder={
				<Group title="Members">
					<ListPlaceholder rows={2} />
				</Group>
			}
		>
			{(library) =>
				library === null ? (
					<Unreachable where={placeName(place)} />
				) : (
					<Group
						title="Members"
						count={library.members.length}
						description={
							library.lastChange === null
								? "No device has changed anything yet"
								: `Last change ${timeAgo(library.lastChange)}`
						}
					>
						<ul {...LIST_GROUP} className="divide-y divide-hairline">
							{library.members.map((member) => (
								<li
									key={`${member.name}-${member.lastSeen}`}
									className={cn(PAGE_SIDES, "flex items-center gap-3 py-3 text-sm")}
								>
									<Monitor aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
									<span className="min-w-0 flex-1 truncate">
										{member.name}
										{member.mine && <span className="text-muted-foreground"> (this device)</span>}
									</span>
									<span className="shrink-0 text-muted-foreground text-xs tabular-nums">
										synced {timeAgo(member.lastSeen)}
									</span>
								</li>
							))}
						</ul>
					</Group>
				)
			}
		</Loaded>
	);
}

function Unreachable({ where = "the library's folder" }: { where?: string }) {
	return (
		<EmptyState kind="gone" title="No library there any more">
			Nothing was found in {where}. Check that it is the right disk.
		</EmptyState>
	);
}
