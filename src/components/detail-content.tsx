import type { ReactNode } from "react";
import { AlbumPanel } from "#/components/album-panel.tsx";
import { ArtistPanel } from "#/components/artist-panel.tsx";
import { DifferingCuesPanel } from "#/components/differing-cues.tsx";
import { DuplicatesPanel } from "#/components/duplicates.tsx";
import { EditTagsPanel } from "#/components/edit-tags-panel.tsx";
import { IssuesPanel } from "#/components/issues-drawer.tsx";
import { JobsPanel } from "#/components/jobs-panel.tsx";
import { MissingPanel } from "#/components/missing-files.tsx";
import { RekordboxExportPanel } from "#/components/rekordbox-view.tsx";
import { SongPanel } from "#/components/song-panel.tsx";
import { SubtagClashesPanel } from "#/components/subtag-clashes.tsx";
import { ValuePanel } from "#/components/value-panel.tsx";
import { type DetailView, PanelScopeContext, useDetail } from "#/context/detail-context.ts";
import { FrameFooterContext } from "#/context/frame-footer.ts";
import { PaneContext } from "#/context/pane-context.ts";
import { PanelBarContext, type PanelBarSlots } from "#/context/panel-bar.tsx";
import { detailViewKey } from "#/lib/detail-views.ts";
import { useKeyScope } from "#/lib/keys.ts";
import { isTagging } from "#/lib/tagging-session.ts";
import { useSwapMotion } from "#/lib/use-swap-motion.ts";
import { tagKeyFor, useToggleTag } from "#/lib/use-tag-keys.ts";

/**
 * A tag key while the side panel or a card shows a song and has the keys: the key turns its tag
 * on or off for that song, unless a shortcut keeps it (`tagKeyFor`). While tagging while listening
 * it is left to the app, for the playing song.
 */
function SongTagKeys({ trackId }: { trackId: number }) {
	const toggleTag = useToggleTag();
	useKeyScope({
		name: "tag key, on the song in the side panel",
		layer: "pane",
		pane: "panel",
		onKey: (e, reach) => {
			const tagId = reach === "all" && !isTagging() ? tagKeyFor(e) : null;
			if (tagId === null) {
				return false;
			}
			toggleTag(tagId, [trackId]);
			return true;
		},
	});
	return null;
}

function Content({ view }: { view: DetailView }) {
	switch (view.kind) {
		case "song":
			return (
				<>
					<SongTagKeys trackId={view.trackId} />
					<SongPanel trackId={view.trackId} list={view.list} />
				</>
			);
		case "album":
			return <AlbumPanel albumKey={view.key} />;
		case "artist":
			return <ArtistPanel name={view.name} />;
		case "value":
			return <ValuePanel field={view.field} value={view.value} />;
		case "edit":
			return <EditTagsPanel target={view.target} />;
		case "missing":
			return <MissingPanel />;
		case "issues":
			return <IssuesPanel />;
		case "duplicates":
			return <DuplicatesPanel />;
		case "subtagClashes":
			return <SubtagClashesPanel />;
		case "differingCues":
			return <DifferingCuesPanel />;
		case "rekordboxExport":
			return <RekordboxExportPanel />;
		case "jobs":
			return <JobsPanel />;
	}
}

/**
 * A view's content, in a card or the side panel: `slots` are the places in the top bar where it
 * puts its title and buttons. Its unsaved changes are saved or asked about on leaving.
 */
export function DetailBody({ view, slots }: { view: DetailView; slots: PanelBarSlots }): ReactNode {
	const { UnsavedScope } = useDetail();
	const shown = detailViewKey(view);
	const eases = useSwapMotion(shown);
	return (
		<PanelBarContext.Provider value={slots}>
			<FrameFooterContext.Provider value={slots.footer}>
				<PanelScopeContext.Provider value>
					<PaneContext.Provider value="panel">
						<UnsavedScope>
							{/* Each new thing eases in; switching a song's tab does not. */}
							<div key={shown} className={eases && "fold-clip"}>
								<div className={eases}>
									<Content view={view} />
								</div>
							</div>
						</UnsavedScope>
					</PaneContext.Provider>
				</PanelScopeContext.Provider>
			</FrameFooterContext.Provider>
		</PanelBarContext.Provider>
	);
}
