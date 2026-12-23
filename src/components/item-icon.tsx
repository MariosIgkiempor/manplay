import {
	Activity,
	ArrowDownToLine,
	Database,
	Drum,
	EyeOff,
	FileAudio,
	Folder,
	FolderInput,
	Image,
	ListMusic,
	Settings2,
	Shapes,
	Sparkles,
	Tag,
} from "lucide-react";
import type { ReactNode } from "react";
import type { ItemKind } from "#/lib/api.ts";
import type { RowItemKind } from "#/lib/moments.ts";

/** The mark of each kind of shared item, as the sidebar draws it. */
export const ITEM_ICON: Record<ItemKind, ReactNode> = {
	tag: <Tag />,
	playlist: <ListMusic />,
	smart_playlist: <Sparkles />,
};

/** The mark of everything a row of changes can be about, besides songs and files. */
export const ROW_ICON: Record<RowItemKind, ReactNode> = {
	...ITEM_ICON,
	smart_folder: <Folder />,
	metadata: <Database />,
	library_setting: <Settings2 />,
	ignored_paths: <EyeOff />,
	analysis: <Activity />,
	cues: <Drum />,
	song_tags: <FileAudio />,
	covers: <Image />,
	songs_added: <ArrowDownToLine />,
	files: <FolderInput />,
	other: <Shapes />,
};
