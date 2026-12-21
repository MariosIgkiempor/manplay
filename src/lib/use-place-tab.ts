import { useNavigate, useSearch } from "@tanstack/react-router";

/**
 * The open tab of a place's page, kept in the address as `?tab=` so it can be linked to and is
 * still open after a reload; `first` while the address names none of `tabs`.
 */
export function usePlaceTab<T extends string>(
	tabs: readonly [T, ...T[]],
	first: T = tabs[0],
): [T, (tab: T) => void] {
	const navigate = useNavigate();
	const named: unknown = useSearch({ strict: false, select: ({ tab }) => tab });
	const open = (next: T) =>
		void navigate({
			to: ".",
			search: (prev: object) => ({ ...prev, tab: next }),
			// A tab is only another view of the page.
			replace: true,
		});
	return [tabs.find((t) => t === named) ?? first, open];
}
