import { Play } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import { HeaderMenu, type HeaderMenuItem, shownEntries } from "#/components/header-menu.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ButtonGroup } from "#/components/ui/button-group.tsx";
import { usePlayer } from "#/context/player-context.ts";
import type { Track } from "#/lib/api.ts";
import type { SheetEntry } from "#/lib/phone-menu.ts";
import type { TourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

interface NamedAction {
	label: string;
	icon: ReactNode;
	/** Its word where there is no room for the whole label, in place of the icon alone. */
	short?: string | undefined;
	disabled?: boolean | undefined;
	hint?: string | undefined;
	/** While what it opens beside the page is open. */
	pressed?: boolean | undefined;
	/** The tutorial's name for the button, when it lights it. */
	tour?: TourTarget | undefined;
}

/**
 * The one thing a page is come to for, as its header's button: what it does, or the card it
 * `opens`, given the button that card grows out of. The header draws the button, so every page's
 * looks the same.
 */
export type HeaderAction =
	| (NamedAction & { onSelect: () => void })
	| (NamedAction & { opens: (button: ReactElement) => ReactNode })
	/** Plays these songs; a phone puts it at the end of the figures. */
	| { play: readonly Track[] };

/** The rows of a header's `⋯`. */
export type HeaderMenuRows = readonly SheetEntry[];

function ActionButton({
	action,
	iconAlone,
	size,
}: {
	action: HeaderAction;
	iconAlone: boolean;
	size: "default" | "sm";
}) {
	const player = usePlayer();
	const named: NamedAction & { onSelect?: () => void } =
		"play" in action
			? {
					label: "Play",
					icon: <Play />,
					disabled: action.play.length === 0,
					onSelect: () => player.play(action.play, 0),
				}
			: action;
	const square = iconAlone && named.short === undefined;
	const button = (
		<Button
			variant="outline"
			className="aria-pressed:bg-muted"
			size={square ? (size === "sm" ? "icon-sm" : "icon") : size}
			aria-label={iconAlone ? named.label : undefined}
			aria-pressed={named.pressed}
			data-hint={named.hint}
			data-tour={named.tour}
			disabled={named.disabled}
			onClick={named.onSelect}
		>
			{iconAlone ? (
				(named.short ?? named.icon)
			) : (
				<>
					{named.icon}
					<span className={cn(named.icon && "sm:@max-[26rem]/main:sr-only")}>{named.label}</span>
				</>
			)}
		</Button>
	);
	return "opens" in action ? action.opens(button) : button;
}

/** A menu's only row, which is a button instead; an on/off row needs its tick, so it stays one. */
function onlyRow(menu: HeaderMenuRows): HeaderMenuItem | null {
	const [first, ...others] = shownEntries(menu);
	return first === undefined ||
		first === "separator" ||
		"items" in first ||
		first.checked !== undefined ||
		others.length > 0
		? null
		: { ...first, onSelect: () => void first.onSelect() };
}

/**
 * A header's buttons: the page's main action, and everything else in the `⋯` joined to it. With no
 * main action, a menu of one row is that row's button. In a phone's bar each stands alone.
 */
export function HeaderTools({
	action,
	menu = [],
	size = "default",
	iconAlone = false,
	joined = true,
}: {
	action?: HeaderAction | undefined;
	menu?: HeaderMenuRows | undefined;
	size?: "default" | "sm";
	/** The action without its word, where there is no room for it. */
	iconAlone?: boolean;
	joined?: boolean;
}) {
	const only = action === undefined ? onlyRow(menu) : null;
	const main = action ?? (only && { icon: null, short: only.alone, ...only });
	const rows = only === null ? menu : [];
	if (main === null && shownEntries(rows).length === 0) {
		return null;
	}
	const buttons = (
		<>
			{main && <ActionButton action={main} iconAlone={iconAlone} size={size} />}
			<HeaderMenu entries={rows} size={size} />
		</>
	);
	return joined ? <ButtonGroup size={size}>{buttons}</ButtonGroup> : buttons;
}
