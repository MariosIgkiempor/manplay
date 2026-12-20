import { MenuContextTrigger } from "@ui-sdk/react/menu";
import { type ReactNode, useContext, useState } from "react";
import { MenuItems, MenuLabel, MenuSeparator } from "#/components/menu.tsx";
import { PlaylistSubmenu } from "#/components/playlist-submenu.tsx";
import { TagSubmenu } from "#/components/tag-submenu.tsx";
import { ContextMenuPopup, MenuRoot } from "#/components/ui/popup.tsx";
import { TrackOrderContext } from "#/context/track-order.ts";
import { popup } from "#/lib/menu-styles.ts";
import { openHeldMenu } from "#/lib/phone-menu.ts";
import { type TrackMenu, useTrackMenuEntries } from "#/lib/track-menu.tsx";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

interface Props extends Omit<TrackMenu, "order"> {
	children: ReactNode;
}

/**
 * Wraps `children` so a right-click offers what can be done to `tracks`: play, add to a playlist,
 * tag, rename, edit metadata, analyze, and go to their album or artist.
 *
 * Grids and lists wrap hundreds of rows in one each, so the menu's items (and the hooks they read)
 * are built only once the menu first opens, not as the page draws.
 */
export function AddToPlaylistMenu({ children, ...menu }: Props) {
	const [opened, setOpened] = useState(false);
	const phone = usePhoneLayout();
	const order = useContext(TrackOrderContext);
	return (
		<MenuRoot
			// On a phone a long press or the row's button opens the menu sheet instead.
			{...(phone ? { open: false } : {})}
			onOpenChange={(next, details) => {
				if (next && phone) {
					openHeldMenu({ kind: "songs", menu: { ...menu, order } }, details);
				} else if (next) {
					setOpened(true);
				}
			}}
		>
			<MenuContextTrigger>{children}</MenuContextTrigger>
			{opened && <TrackMenuPopup {...menu} />}
		</MenuRoot>
	);
}

/** The menu itself, drawn from the first time it opens. */
function TrackMenuPopup(props: Omit<Props, "children">) {
	const order = useContext(TrackOrderContext);
	const { play, edits } = useTrackMenuEntries({ ...props, order });
	const { tracks, label } = props;
	return (
		// Focus stays where the chosen item put it, e.g. in a rename field it opened.
		<ContextMenuPopup className={popup} finalFocus="none">
			<MenuLabel>{label}</MenuLabel>
			<MenuItems items={play} />
			<MenuSeparator />
			<PlaylistSubmenu tracks={tracks} />
			<TagSubmenu tracks={tracks} />
			<MenuSeparator />
			<MenuItems items={edits} />
		</ContextMenuPopup>
	);
}
