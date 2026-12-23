import {
	keepPreviousData,
	type MutationState,
	skipToken,
	type UseQueryResult,
	useMutation,
	useMutationState,
	useQuery,
	useQueryClient,
} from "@tanstack/react-query";
import { useEffect, useMemo, useRef } from "react";
import {
	type ExportList,
	type ExportSelection,
	exportListSongs,
	exportLists,
	exportToUsb,
	exportWordTags,
	type LibraryOrigin,
	listPlaylists,
	TAGS_BY_NAME,
	type Tag,
	type UsbDrive,
	type UsbExportProgress,
	type UsbExportReport,
	type UsbLibrary,
	usbExportPreview,
	usbExportSelection,
	type WordTag,
} from "#/lib/api.ts";
import { type ExportSources, parentsOfChosen, type RowKey, rowKeyOf } from "#/lib/export-rows.ts";
import { EMPTY_SELECTION } from "#/lib/export-selection.ts";
import { feel } from "#/lib/haptics.ts";
import { useDebounced } from "#/lib/use-debounced.ts";
import { useLibraryTags, useTagOrder } from "#/lib/use-library-tags.ts";
import { useSmartPlaylists, useSmartTree } from "#/lib/use-smart.ts";
import { refreshDrives, USB_PREVIEWS, usbPreviewKey, useUsbLibrary } from "#/lib/use-usb.ts";

/** How long a choice has to rest before what it would change is worked out again. */
const PREVIEW_DELAY_MS = 200;

// ---- what can be chosen --------------------------------------------------------

const NO_TAGS: readonly string[] = [];

/** What the library has to export, shared by every list that chooses from it. */
export function useExportSources(tagOnly: readonly string[] = NO_TAGS) {
	const playlists = useQuery({ queryKey: ["playlists"], queryFn: listPlaylists });
	const tags = useLibraryTags();
	const smart = useSmartPlaylists();
	const smartFolders = useSmartTree();
	const tagOrder = useTagOrder();
	const lists = useQuery({
		queryKey: ["export-lists", tagOnly, tagOrder],
		queryFn: tagOrder === null ? skipToken : () => exportLists(tagOnly, tagOrder),
		placeholderData: keepPreviousData,
	});
	const read = [playlists, tags, smart, smartFolders];
	useFollowLibrary(Math.max(...read.map((query) => query.dataUpdatedAt)));
	const sources = useMemo(
		(): ExportSources | null =>
			playlists.data && tags.data && smart.data && lists.data
				? { playlists: playlists.data, tags: tags.data, smart: smart.data, lists: lists.data }
				: null,
		[playlists.data, tags.data, smart.data, lists.data],
	);
	return { queries: [playlists, tags, smart, lists] as const, sources };
}

/** The tags a choice's exported names show in words though emoji are on, by the choice. */
const WORD_TAGS_KEY = ["export-word-tags"] as const;

/** Everything worked out from the songs of the playlists and tags, and from their names. */
const FROM_LIBRARY = [
	["export-lists"],
	["export-list-songs"],
	USB_PREVIEWS,
	WORD_TAGS_KEY,
] as const;

/**
 * Works out sizes, songs and the preview again when the library's lists were read again: an edit,
 * or another device's, may have changed what would be exported while the page is open.
 */
function useFollowLibrary(readAt: number) {
	const queryClient = useQueryClient();
	const followed = useRef(readAt);
	useEffect(() => {
		// The first read is the one everything else is already worked out from.
		if (followed.current !== 0 && followed.current !== readAt) {
			for (const queryKey of FROM_LIBRARY) {
				void queryClient.invalidateQueries({ queryKey });
			}
		}
		followed.current = readAt;
	}, [queryClient, readAt]);
}

/** The songs of a playlist, smart playlist or tag, read only while something shows them. */
export function useExportListSongs(origin: LibraryOrigin | null, tagOnly: readonly string[]) {
	return useQuery({
		queryKey: ["export-list-songs", origin, origin?.kind === "tag" ? tagOnly : NO_TAGS],
		queryFn: origin === null ? skipToken : () => exportListSongs(origin, tagOnly),
	});
}

// ---- the choice for a drive ----------------------------------------------------

/** How the Export tab was left: kept while the app runs, so every page of it shows the same. */
interface ExportDraft {
	/** Null until something is changed from what was last exported. */
	selection: ExportSelection | null;
	/** The tags folded open; null until one is pressed. */
	openTags: ReadonlySet<string> | null;
	query: string;
	/** The row whose songs show; null for the first chosen one. */
	focus: RowKey | null;
}

const UNTOUCHED: ExportDraft = { selection: null, openTags: null, query: "", focus: null };

const draftKey = (drive: UsbDrive) => ["usb-export-draft", drive.id] as const;

export function useExportDraft(drive: UsbDrive) {
	const queryClient = useQueryClient();
	const draft = useQuery<ExportDraft>({
		queryKey: draftKey(drive),
		queryFn: skipToken,
		initialData: UNTOUCHED,
		staleTime: Number.POSITIVE_INFINITY,
		gcTime: Number.POSITIVE_INFINITY,
	});
	const change = (next: Partial<ExportDraft>) => {
		queryClient.setQueryData<ExportDraft>(draftKey(drive), (last = UNTOUCHED) => ({
			...last,
			...next,
		}));
	};
	return { draft: draft.data ?? UNTOUCHED, change };
}

/** The choice for a drive nothing was exported to yet: the lists whose names it already has. */
export function selectionFromDrive(
	lists: readonly ExportList[],
	library: UsbLibrary | undefined,
): ExportSelection {
	const playlists = library?.playlists ?? [];
	const isThere = ({ folders, name }: ExportList) => {
		const parent = folders.reduce<number | undefined>(
			(within, folder) =>
				playlists.find((p) => p.parentId === within && p.isFolder && p.name === folder)?.id,
			0,
		);
		return playlists.some((p) => p.parentId === parent && !p.isFolder && p.name === name);
	};
	const there = lists.filter(isThere).map((list) => list.origin);
	return {
		...EMPTY_SELECTION,
		playlists: there.flatMap((o) => (o.kind === "playlist" ? [o.id] : [])),
		smart: there.flatMap((o) => (o.kind === "smart" ? [o.id] : [])),
		computed: there.flatMap((o) => (o.kind === "computed" ? [o.key] : [])),
		tags: there.flatMap((o) => (o.kind === "tag" ? [o.name] : [])),
	};
}

/** The choice the tab opens with: what was last exported to the drive, else what it has. */
function useStartingSelection(
	drive: UsbDrive,
	saved: UseQueryResult<ExportSelection | null>,
	lists: readonly ExportList[] | undefined,
): ExportSelection | null {
	const first = saved.isSuccess && saved.data === null;
	const library = useUsbLibrary(first && drive.hasLibrary ? drive.mount : null);
	// A library that cannot be read has no names to go by; the preview says what is wrong with it.
	const read = !drive.hasLibrary || library.isSuccess || library.isError;
	return useMemo(() => {
		if (saved.data) {
			return saved.data;
		}
		return first && read && lists ? selectionFromDrive(lists, library.data) : null;
	}, [saved.data, first, read, lists, library.data]);
}

// ---- what the export would change ----------------------------------------------

/** Whether the preview shown is of the choice as it is now, so an export does what it says. */
export function isPreviewOfChoice(preview: {
	chosen: ExportSelection | null;
	/** The choice the preview was asked for. */
	previewed: ExportSelection | null;
	isSuccess: boolean;
	/** It is still the one of the choice before. */
	isPlaceholderData: boolean;
	isFetching: boolean;
}): boolean {
	return (
		preview.chosen !== null &&
		preview.chosen === preview.previewed &&
		preview.isSuccess &&
		!preview.isPlaceholderData &&
		!preview.isFetching
	);
}

/**
 * What the choice would change on the drive, following it. The last answer stays until the next
 * one is there. An answer is kept under the choice it is for, so a late one is never shown for
 * another.
 */
function useExportPreview(drive: UsbDrive, chosen: ExportSelection | null, running: boolean) {
	const previewed = useDebounced(chosen, PREVIEW_DELAY_MS) ?? chosen;
	const tagOrder = useTagOrder();
	const preview = useQuery({
		queryKey: [...usbPreviewKey(drive.mount), previewed, tagOrder],
		queryFn:
			previewed === null || tagOrder === null || running
				? skipToken
				: () => usbExportPreview(drive.mount, previewed, tagOrder),
		placeholderData: keepPreviousData,
		// Thousands of songs, new each time: comparing them with the last ones costs more than it saves.
		structuralSharing: false,
		gcTime: 30_000,
	});
	return {
		diff: preview.data ?? null,
		settled: isPreviewOfChoice({ ...preview, chosen, previewed }),
		error: preview.isError ? String(preview.error) : null,
		retry: () => void preview.refetch(),
	};
}

const NO_WORD_TAGS: readonly WordTag[] = [];

/**
 * The tags the choice's exported names would show in words, though the library has emoji on in
 * exported names, because they have no icon. Each leaves as it is given one.
 */
export function useWordTags(chosen: ExportSelection | null): readonly WordTag[] {
	const asked = useDebounced(chosen, PREVIEW_DELAY_MS) ?? chosen;
	const tagOrder = useTagOrder();
	const wordTags = useQuery({
		queryKey: [...WORD_TAGS_KEY, asked, tagOrder],
		queryFn:
			asked === null || tagOrder === null ? skipToken : () => exportWordTags(asked, tagOrder),
		placeholderData: keepPreviousData,
	});
	return wordTags.data ?? NO_WORD_TAGS;
}

// ---- the export ----------------------------------------------------------------

/** The export to a drive; `meta` says which, for the status bar and the drive's page. */
export const USB_EXPORT_KEY = ["usb-export"] as const;

export interface UsbExportMeta extends Record<string, unknown> {
	drive: string;
	mount: string;
}

/** How far the running export is, written as its events arrive (`jobs-provider.tsx`). */
export const USB_EXPORT_PROGRESS_KEY = ["usb-export-progress"] as const;

type ExportState = MutationState<UsbExportReport, Error, ExportSelection>;

/** Every export started since the app opened and not put away, the newest last. */
export function useUsbExportRuns() {
	return useMutationState({
		filters: { mutationKey: USB_EXPORT_KEY },
		select: (mutation) => ({
			id: mutation.mutationId,
			meta: mutation.options.meta as UsbExportMeta,
			state: mutation.state as ExportState,
		}),
	});
}

export function useUsbExportProgress(): UsbExportProgress | null {
	const progress = useQuery<UsbExportProgress | null>({
		queryKey: USB_EXPORT_PROGRESS_KEY,
		queryFn: skipToken,
		initialData: null,
		staleTime: Number.POSITIVE_INFINITY,
	});
	return progress.data ?? null;
}

/** The drive's last export, running or ended, whichever page started it, and how to start one. */
export function useUsbExportRun(drive: UsbDrive) {
	const queryClient = useQueryClient();
	const { change } = useExportDraft(drive);
	const tagOrder = useTagOrder();
	const runs = useUsbExportRuns().filter((run) => run.meta.mount === drive.mount);
	const dismiss = () => {
		const cache = queryClient.getMutationCache();
		for (const run of cache.findAll({ mutationKey: USB_EXPORT_KEY })) {
			if (
				(run.options.meta as UsbExportMeta | undefined)?.mount === drive.mount &&
				run.state.status !== "pending"
			) {
				cache.remove(run);
			}
		}
	};
	const start = useMutation({
		mutationKey: USB_EXPORT_KEY,
		meta: { drive: drive.name, mount: drive.mount } satisfies UsbExportMeta,
		// Its summary stays until it is put away.
		gcTime: Number.POSITIVE_INFINITY,
		mutationFn: (selection: ExportSelection) =>
			exportToUsb(drive.mount, selection, tagOrder ?? TAGS_BY_NAME),
		onMutate: () => queryClient.setQueryData(USB_EXPORT_PROGRESS_KEY, null),
		onSuccess: (_, selection) => {
			feel("done");
			// The backend saved it, so it is what the tab starts from now.
			queryClient.setQueryData(["usb-export-selection", drive.id], selection);
			change({ selection: null });
		},
		onError: () => feel("failed"),
		onSettled: () => refreshDrives(queryClient),
	});
	return {
		latest: runs.at(-1)?.state ?? null,
		start: (selection: ExportSelection) => {
			dismiss();
			start.mutate(selection);
		},
		dismiss,
	};
}

// ---- the tab -------------------------------------------------------------------

/** Everything the Export tab and a phone's songs screen show for a drive. */
export function useUsbExport(drive: UsbDrive) {
	const { draft, change } = useExportDraft(drive);
	const run = useUsbExportRun(drive);
	const saved = useQuery({
		queryKey: ["usb-export-selection", drive.id],
		queryFn: () => usbExportSelection(drive.id),
	});
	const { queries, sources } = useExportSources((draft.selection ?? saved.data)?.tagOnly);
	const starting = useStartingSelection(drive, saved, sources?.lists);
	const selection = draft.selection ?? starting;
	const preview = useExportPreview(drive, selection, run.latest?.status === "pending");
	const wordTags = useWordTags(selection);
	const openAtFirst = useOpenAtFirst(sources?.tags, starting);
	return {
		drive,
		queries: [...queries, saved] as const,
		sources,
		selection,
		choose: (next: ExportSelection) => change({ selection: next }),
		preview,
		wordTags,
		run,
		openTags: draft.openTags ?? openAtFirst,
		setOpenTags: (openTags: ReadonlySet<string>) => change({ openTags }),
		query: draft.query,
		setQuery: (query: string) => change({ query }),
		focus: draft.focus,
		setFocus: (focus: RowKey) => change({ focus }),
	};
}

export type UsbExportTab = ReturnType<typeof useUsbExport>;

/** The tags folded open at first: those above what the choice started with. */
export function useOpenAtFirst(
	tags: readonly Tag[] | undefined,
	starting: ExportSelection | null,
): ReadonlySet<string> {
	return useMemo(() => parentsOfChosen(tags ?? [], starting?.tags ?? []), [tags, starting]);
}

/** The origin of the row at `key`, or null for one only the drive has. */
export function originOf(sources: ExportSources, key: RowKey): LibraryOrigin | null {
	const origin = sources.lists.find((list) => rowKeyOf(list.origin) === key)?.origin;
	return origin === undefined || origin.kind === "drive" ? null : origin;
}
