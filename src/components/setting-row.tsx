import type { ReactNode } from "react";
import { Group } from "#/components/screen.tsx";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { cn } from "#/lib/utils.ts";

/**
 * A group of labelled rows, as used for settings across the app: a `Group` in the screen's well,
 * named when it has a title.
 */
export function SettingRows({
	title,
	icon,
	description,
	children,
	className,
}: {
	title?: string | undefined;
	icon?: ReactNode;
	description?: ReactNode;
	children: ReactNode;
	className?: string;
}) {
	return (
		<Group
			title={title}
			icon={icon}
			description={description}
			rowsClassName={cn(PAGE_SIDES, className)}
		>
			{children}
		</Group>
	);
}

/** A labelled setting: name on the left, control on the right. */
export function SettingRow({
	label,
	title,
	children,
}: {
	label: ReactNode;
	title?: string;
	children: ReactNode;
}) {
	return (
		<div
			className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2"
			data-hint={title}
		>
			<span className="text-sm">{label}</span>
			<div className="flex flex-wrap items-center gap-1.5">{children}</div>
		</div>
	);
}
