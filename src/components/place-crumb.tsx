import { useNavigate } from "@tanstack/react-router";
import { MenuItem, MenuSeparator, MenuTrigger } from "@ui-sdk/react/menu";
import { Check, ChevronsUpDown, LayoutGrid, Plus } from "lucide-react";
import { BrandIcon } from "#/components/brand-icon.tsx";
import { MenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import {
	type PlaceKey,
	type PlaceOption,
	type PlaceSection,
	useBackupPlaces,
	useGearPlaces,
	useImportPlaces,
} from "#/lib/places.ts";

const item =
	"flex cursor-default items-center gap-2 rounded-md py-1.5 pr-2 pl-2 text-foreground text-sm outline-none data-[highlighted]:bg-muted";

/** What a section's crumb says, and the overview its menu opens with. */
const SECTIONS: Record<
	PlaceSection,
	{
		title: string;
		others: string;
		overview: { to: "/import" | "/backups" | "/usb"; label: string };
	}
> = {
	import: { title: "Import", others: "sources", overview: { to: "/import", label: "All sources" } },
	backups: {
		title: "Backups",
		others: "Backups",
		overview: { to: "/backups", label: "All Backups" },
	},
	gear: {
		title: "DJ gear",
		others: "drives and files",
		overview: { to: "/usb", label: "All USB drives" },
	},
};

function useSectionPlaces(section: PlaceSection): PlaceOption[] {
	const places = {
		import: useImportPlaces(),
		backups: useBackupPlaces(),
		gear: useGearPlaces(),
	};
	return places[section];
}

/**
 * `Backups ▾` (or `Import ▾`, `DJ gear ▾`) above a place's title: one menu to the section's
 * overview or a sibling. The page's own name is its title, so the crumb doesn't repeat it.
 */
export function PlaceCrumb({ section, current }: { section: PlaceSection; current: PlaceKey }) {
	const navigate = useNavigate();
	const places = useSectionPlaces(section);
	const { title, others, overview } = SECTIONS[section];
	return (
		<span className="inline-flex min-w-0 items-center">
			<MenuRoot>
				<MenuTrigger
					aria-label={`${title}: other ${others}`}
					className="-mx-1 inline-flex min-w-0 items-center gap-1 rounded px-1 py-0.5 outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/60 data-[open]:bg-muted data-[open]:text-foreground"
				>
					<span className="truncate">{title}</span>
					<ChevronsUpDown className="size-3.5 shrink-0" />
				</MenuTrigger>
				<MenuPopup sideOffset={4} align="start" className="card-surface min-w-48 p-1 outline-none">
					<MenuItem className={item} onSelect={() => void navigate({ to: overview.to })}>
						<LayoutGrid className="size-4 text-muted-foreground" />
						<span className="flex-1">{overview.label}</span>
					</MenuItem>
					{places.length > 0 && <MenuSeparator className="-mx-1 my-1 h-px bg-border" />}
					{places.map((p) => (
						<MenuItem
							key={p.key}
							className={item}
							onSelect={() => {
								p.go();
							}}
						>
							<BrandIcon brand={p.brand} className="size-4 rounded-[4px] ring-0" />
							<span className="flex-1 truncate">{p.label}</span>
							{p.key === current && <Check className="size-3.5 text-primary" />}
						</MenuItem>
					))}
					{section === "backups" && (
						<>
							{places.length > 0 && <MenuSeparator className="-mx-1 my-1 h-px bg-border" />}
							<MenuItem
								className={item}
								onSelect={() => void navigate({ to: "/backups/add", search: {} })}
							>
								<Plus className="size-4 text-muted-foreground" />
								<span className="flex-1">New Backup…</span>
								{current === "add" && <Check className="size-3.5 text-primary" />}
							</MenuItem>
						</>
					)}
				</MenuPopup>
			</MenuRoot>
		</span>
	);
}
