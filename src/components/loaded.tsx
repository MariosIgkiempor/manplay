import type { UseQueryResult } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { EmptyState, ErrorState } from "#/components/page.tsx";
import { Group } from "#/components/screen.tsx";
import { popMotion, reducedMotion } from "#/lib/motion.ts";
import { PAGE_SIDES, ROWS } from "#/lib/page-layout.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { cn } from "#/lib/utils.ts";

/** How long a read may take before its placeholder shows, so a quick one never flashes. */
const PLACEHOLDER_DELAY_MS = 300;

type Read = Pick<UseQueryResult<unknown>, "isPending" | "isError" | "error" | "data" | "refetch">;

/** What each read holds once it is there. */
type DataOf<Q extends readonly Read[]> = { [K in keyof Q]: Exclude<Q[K]["data"], undefined> };

/** Where a placeholder that was seen has just been taken out, and what else was there. */
interface Vacated {
	parent: Element;
	had: ReadonlySet<Element>;
}

/** Lets what takes a placeholder's place fade and rise in, as a `fold-in` does. */
function easeInto({ parent, had }: Vacated) {
	if (reducedMotion()) {
		return;
	}
	for (const part of parent.children) {
		if (!had.has(part)) {
			part.animate(
				[
					{ opacity: 0, translate: "0 6px" },
					{ opacity: 1, translate: "0 0" },
				],
				popMotion(),
			);
		}
	}
}

/**
 * What a page or list reads, shown only once all of it is there. While it is read: a placeholder
 * of the same shape. When a read fails: what went wrong, with Try again. Never an empty list in
 * either case, which would say there is nothing.
 */
export function Loaded<const Q extends readonly Read[]>({
	queries,
	what,
	placeholder,
	phonePlaceholder,
	children,
}: {
	queries: Q;
	/** What is read, in a few words: "destinations". */
	what: string;
	/** Stands in while reading, in the shape of what comes. A turntable spinning up without one. */
	placeholder?: ReactNode;
	/** The same on a phone only, for a page a computer reads behind a turntable. */
	phonePlaceholder?: ReactNode;
	children: (...data: DataOf<Q>) => ReactNode;
}) {
	const vacated = useRef<Vacated | null>(null);
	const onGone = useCallback((place: Vacated) => {
		vacated.current = place;
	}, []);
	const reading = queries.some((q) => q.isPending);
	// biome-ignore lint/correctness/useExhaustiveDependencies: as the reading ends
	useLayoutEffect(() => {
		if (vacated.current) {
			easeInto(vacated.current);
			vacated.current = null;
		}
	}, [reading]);
	const phone = usePhoneLayout();
	const shape = placeholder ?? (phone ? phonePlaceholder : undefined);
	const failed = queries.find((q) => q.isError);
	if (failed) {
		return (
			<ErrorState
				what={what}
				error={String(failed.error)}
				onRetry={() => {
					for (const q of queries) {
						if (q.isError) {
							void q.refetch();
						}
					}
				}}
			/>
		);
	}
	if (reading) {
		return (
			<Reading what={what} onGone={onGone}>
				{shape ?? <EmptyState kind="loading" title={`Reading ${what}…`} />}
			</Reading>
		);
	}
	// Every read is there: the boundary where their data stops being optional.
	return children(...(queries.map((q) => q.data) as unknown as DataOf<Q>));
}

/**
 * Holds the placeholder's space at once and shows it after a moment. One that was seen says so as
 * it goes (`onGone`): a read quicker than that is there at once, with nothing to ease.
 */
function Reading({
	what,
	onGone,
	children,
}: {
	what: string;
	onGone: (place: Vacated) => void;
	children: ReactNode;
}) {
	const [shown, setShown] = useState(false);
	const seen = useRef(false);
	const leave = useCallback(
		(output: HTMLElement | null) =>
			output === null
				? undefined
				: () => {
						const parent = output.parentElement;
						if (seen.current && parent) {
							onGone({ parent, had: new Set(parent.children) });
						}
					},
		[onGone],
	);
	useEffect(() => {
		const timer = setTimeout(() => {
			seen.current = true;
			setShown(true);
		}, PLACEHOLDER_DELAY_MS);
		return () => clearTimeout(timer);
	}, []);
	return (
		<output
			ref={leave}
			aria-label={`Reading ${what}`}
			className={cn("block", !shown && "invisible")}
		>
			{children}
		</output>
	);
}

/** Grey rows in the shape of a list of places or songs: a mark, a name and a line under it. */
export function ListPlaceholder({ rows = 3 }: { rows?: number }) {
	return (
		<div aria-hidden className="animate-pulse divide-y divide-hairline motion-reduce:animate-none">
			{Array.from({ length: rows }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: identical rows; their place is their identity
					key={i}
					className={cn(PAGE_SIDES, "flex items-center gap-3 py-3.5")}
				>
					<div className="size-9 shrink-0 rounded-lg bg-muted" />
					<div className="min-w-0 flex-1 space-y-2">
						<div className={cn("h-3 rounded bg-muted", ["w-2/5", "w-1/3", "w-1/2"][i % 3])} />
						<div className="h-2.5 w-24 rounded bg-muted/70" />
					</div>
				</div>
			))}
		</div>
	);
}

/** Grey text in the shape of a list of events: who and when, then a few lines of what. */
export function EventsPlaceholder({ events = 3 }: { events?: number }) {
	return (
		<Group>
			{Array.from({ length: events }, (_, event) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: identical rows; their place is their identity
					key={event}
					aria-hidden
					className={cn(PAGE_SIDES, "animate-pulse space-y-3 py-4 motion-reduce:animate-none")}
				>
					<div className="h-3.5 w-1/2 rounded bg-muted" />
					{["w-3/5", "w-2/5", "w-1/2"].map((width) => (
						<div key={width} className="flex items-center gap-2">
							<div className="size-3.5 rounded bg-muted/70" />
							<div className={cn("h-3 rounded bg-muted/70", width)} />
						</div>
					))}
				</div>
			))}
		</Group>
	);
}

/** Grey song rows in the shape of the app's song list: a cover, a title and an artist under it. */
export function SongsPlaceholder({ rows = 8 }: { rows?: number }) {
	return (
		<div className={cn(ROWS, "animate-pulse motion-reduce:animate-none")}>
			{Array.from({ length: rows }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: identical rows; their place is their identity
					key={i}
					aria-hidden
					className={cn(
						PAGE_SIDES,
						// As tall as the rows that take its place.
						"flex min-h-18 items-center gap-3 py-1.5 max-sm:pointer-coarse:min-h-16",
					)}
				>
					<div className="size-12 shrink-0 rounded-md bg-muted" />
					<div className="min-w-0 flex-1 space-y-2">
						<div className={cn("h-3 rounded bg-muted", ["w-2/5", "w-1/3", "w-1/2"][i % 3])} />
						<div className="h-2.5 w-28 rounded bg-muted/70" />
					</div>
				</div>
			))}
		</div>
	);
}

/** Grey rows in the shape of a folder's files: an icon and a name. */
export function FilesPlaceholder({ rows = 10 }: { rows?: number }) {
	return (
		<div aria-hidden className="animate-pulse motion-reduce:animate-none">
			{Array.from({ length: rows }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: identical rows; their place is their identity
					key={i}
					className="mx-1 flex h-8 items-center gap-2 pl-8"
				>
					<div className="size-4 shrink-0 rounded bg-muted" />
					<div className={cn("h-3 rounded bg-muted", ["w-2/5", "w-1/3", "w-1/2"][i % 3])} />
				</div>
			))}
		</div>
	);
}

/** Grey tiles in the shape of the album or artist grid: a square cover and a name under it. */
export function TilesPlaceholder({
	tiles = 12,
	round = false,
}: {
	tiles?: number;
	round?: boolean;
}) {
	return (
		<div
			aria-hidden
			className="grid animate-pulse grid-cols-[repeat(auto-fill,minmax(min(10rem,42%),1fr))] gap-x-6 gap-y-7.5 motion-reduce:animate-none"
		>
			{Array.from({ length: tiles }, (_, i) => (
				<div
					// biome-ignore lint/suspicious/noArrayIndexKey: identical tiles; their place is their identity
					key={i}
					className="space-y-2"
				>
					<div className={cn("aspect-square bg-muted", round ? "rounded-full" : "rounded-lg")} />
					<div className={cn("h-3 rounded bg-muted", ["w-3/5", "w-1/2", "w-2/3"][i % 3])} />
					<div className="h-2.5 w-1/3 rounded bg-muted/70" />
				</div>
			))}
		</div>
	);
}
