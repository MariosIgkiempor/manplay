import type { ReactNode } from "react";
import { Button } from "#/components/ui/button.tsx";
import { NEEDS_YOU_WORDS, restText, type SplitRead } from "#/lib/needs-you.ts";

/** Which part of a read of the Remote Library is on screen. */
export type ReviewScope = "needsYou" | "everything";

/**
 * Above the review of the Remote Library: what waits for the user and why, what goes on its own,
 * and the switch between the two.
 */
export function NeedsYouBar({
	split,
	scope,
	paused,
	onScope,
}: {
	split: SplitRead;
	scope: ReviewScope;
	paused: boolean;
	onScope: (scope: ReviewScope) => void;
}) {
	const waiting = split.reasons.reduce((n, r) => n + r.files, 0);
	const rest = restText(split.onTheirOwn, paused);
	if (scope === "everything") {
		return (
			<Bar
				title="Everything"
				text={rest}
				action={
					waiting > 0 && (
						<Button size="sm" variant="outline" onClick={() => onScope("needsYou")}>
							Only what needs you
						</Button>
					)
				}
			/>
		);
	}
	return (
		<Bar
			title="Needs you"
			text={rest}
			action={
				split.onTheirOwn > 0 && (
					<Button size="sm" variant="outline" onClick={() => onScope("everything")}>
						Review everything
					</Button>
				)
			}
		>
			<ul className="mt-2 space-y-1 text-sm">
				{split.reasons.map(({ reason, files }) => {
					const words = NEEDS_YOU_WORDS[reason];
					return (
						<li key={reason}>
							<span className="font-medium">
								{files.toLocaleString()} {words.what[files === 1 ? 0 : 1]}
							</span>{" "}
							{words.matter}
							{words.advice !== null && (
								<span className="text-muted-foreground">. {words.advice}</span>
							)}
						</li>
					);
				})}
			</ul>
		</Bar>
	);
}

function Bar({
	title,
	text,
	action,
	children,
}: {
	title: string;
	text: string | null;
	action: ReactNode;
	children?: ReactNode;
}) {
	return (
		<section className="border-b px-[var(--diff-inset)] py-3">
			<div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
				<p className="text-sm">
					<span className="font-semibold">{title}</span>
					{text && <span className="text-muted-foreground"> · {text}</span>}
				</p>
				{action}
			</div>
			{children}
		</section>
	);
}
