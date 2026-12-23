import { ErrorLine } from "#/components/page.tsx";
import { useExitGhost } from "#/lib/exit-ghost.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/** A mutation, as far as its failure goes. */
interface Failing {
	isError: boolean;
	error: unknown;
}

/** Error line for every failed mutation in `mutations`. */
export function MutationErrors({
	mutations,
}: {
	mutations: readonly (Failing & { submittedAt: number })[];
}) {
	return mutations.map(
		(m) => m.isError && <ErrorLine key={m.submittedAt}>{String(m.error)}</ErrorLine>,
	);
}

/**
 * What went wrong with a page's own actions, a line for each failed mutation and each error or
 * message given, at the well's sides: at the top of a page, above what they were done to, or under
 * the rows of a group. Nothing while all is well.
 */
export function PageErrors({
	of,
}: {
	of: readonly (Failing | Error | string | null | undefined | false)[];
}) {
	const fadeOut = useExitGhost();
	const lines = of.flatMap((e) => {
		if (typeof e === "string" || e instanceof Error) {
			return [String(e)];
		}
		if (!e) {
			return [];
		}
		return e.isError ? [String(e.error)] : [];
	});
	if (lines.length === 0) {
		return null;
	}
	return (
		<div ref={fadeOut} className={cn(PAGE_SIDES, "shrink-0 space-y-2 py-3")}>
			{lines.map((line) => (
				<ErrorLine key={line}>{line}</ErrorLine>
			))}
		</div>
	);
}
