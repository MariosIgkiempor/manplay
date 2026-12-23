import { Popover, PopoverTrigger } from "@ui-sdk/react/popover";
import { Check } from "lucide-react";
import * as React from "react";
import { type ReactNode, useState } from "react";
import { FormFooter } from "#/components/form-frame.tsx";
import { NameTemplates } from "#/components/name-templates.tsx";
import { FormSheet, SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { TagName } from "#/components/tag-icon.tsx";
import { Button } from "#/components/ui/button.tsx";
import { GrowPopup } from "#/components/ui/popup.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import type { NamePart, NameTemplate, Naming, SmartListing, SmartRules } from "#/lib/api.ts";
import { askPageEdit } from "#/lib/page-edit.ts";
import { openPhoneMenu } from "#/lib/phone-menu.ts";
import { GENERATED, nameParts, nameText, namingIcons } from "#/lib/smart-name.ts";
import { sameRules } from "#/lib/smart-rules.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useNameTemplates, useSetNaming } from "#/lib/use-smart.ts";
import { cn } from "#/lib/utils.ts";

/** A smart playlist's name in parts: its tags with their icons when the naming shows them. */
export function SmartName({ parts, icons }: { parts: readonly NamePart[]; icons: boolean }) {
	return parts.map((part, i) => (
		// biome-ignore lint/suspicious/noArrayIndexKey: the name is rebuilt whole
		<React.Fragment key={i}>
			{"tag" in part ? (
				icons ? (
					<TagName
						name={part.tag}
						section="smartNames"
						label={part.label}
						className="inline-flex align-[-0.1em]"
					/>
				) : (
					part.label
				)
			) : (
				part.text
			)}
		</React.Fragment>
	));
}

/**
 * The name as it stands while its rules are edited: `rules` are the rules being edited, which
 * the name follows before they are saved. A name by hand stays.
 */
export function useLiveName(
	playlist: SmartListing,
	rules: SmartRules,
	templates: readonly NameTemplate[],
): { parts: readonly NamePart[]; text: string } {
	const made = sameRules(rules, playlist.rules)
		? null
		: nameParts(rules, playlist.naming, templates);
	const parts = made ?? playlist.nameParts;
	return { parts, text: made ? nameText(made) : playlist.name };
}

/** One way of naming, as the choices list it: what it is, and the name it would give. */
interface Choice {
	label: string;
	naming: Naming;
	gives: string | null;
}

function choicesFor(
	playlist: SmartListing,
	rules: SmartRules,
	templates: readonly NameTemplate[],
): Choice[] {
	const icons = namingIcons(playlist.naming);
	const made = (naming: Naming) => nameText(nameParts(rules, naming, templates) ?? []);
	const generated: Naming = { kind: "generated", icons };
	return [
		{ label: "After its tags", naming: generated, gives: made(generated) },
		...templates.map((t): Choice => {
			const naming: Naming = { kind: "template", template: t.id, icons };
			return { label: t.name, naming, gives: made(naming) };
		}),
		{ label: "By hand", naming: { kind: "byHand" }, gives: null },
	];
}

function sameChoice(a: Naming, b: Naming): boolean {
	if (a.kind === "template" && b.kind === "template") {
		return a.template === b.template;
	}
	return a.kind === b.kind;
}

/**
 * A smart playlist's name, pressed to choose how it is named: after its tags, after a name
 * template, or by hand (which starts a rename); whether its tags show their icons; and back to
 * the name its tags make. On a phone the choices rise in the menu sheet.
 */
export function SmartNaming({
	playlist,
	rules,
	children,
}: {
	playlist: SmartListing;
	/** The rules being edited, which the choices' names follow. */
	rules: SmartRules;
	/** The name as drawn. */
	children: ReactNode;
}) {
	const [open, setOpen] = useState(false);
	/** The popover shows the library's name templates to edit in place of the choices. */
	const [editing, setEditing] = useState(false);
	const phone = usePhoneLayout();
	const templates = useNameTemplates().data ?? [];
	const setNaming = useSetNaming(playlist);
	const { naming } = playlist;
	const byHand = naming.kind === "byHand";
	const choices = choicesFor(playlist, rules, templates);
	const choose = (next: Naming) => {
		setOpen(false);
		if (next.kind === "byHand") {
			askPageEdit({ kind: "smart_playlist", id: playlist.id }, "rename");
		} else {
			setNaming.mutate(next);
		}
	};
	const setIcons = (icons: boolean) =>
		naming.kind !== "byHand" && setNaming.mutate({ ...naming, icons });
	const trigger = {
		className:
			// A phone's nav bar lies over its top, so it reaches further down.
			"max-w-full truncate rounded-md text-left touch-line max-sm:-mb-2 max-sm:pb-2 outline-none decoration-transparent underline-offset-4 transition-colors hover:underline hover:decoration-current focus-visible:ring-2 focus-visible:ring-ring/60",
	};
	if (phone) {
		return (
			<>
				<button
					type="button"
					{...trigger}
					onClick={() =>
						openPhoneMenu({
							kind: "entries",
							name: "Naming",
							head: <SheetHead title="Naming" />,
							entries: [
								...choices.map((c) => ({
									label: c.label,
									detail: c.gives ?? undefined,
									checked: sameChoice(c.naming, naming),
									onSelect: () => choose(c.naming),
								})),
								"separator",
								{
									label: "Tag icons",
									checked: namingIcons(naming),
									disabled: byHand,
									onSelect: () => setIcons(!namingIcons(naming)),
								},
								{ label: "Name templates…", onSelect: () => setEditing(true) },
							],
						})
					}
				>
					{children}
				</button>
				<FormSheet open={editing} title="Name templates" onClose={() => setEditing(false)}>
					<NameTemplates onDone={() => setEditing(false)} />
				</FormSheet>
			</>
		);
	}
	return (
		<Popover
			open={open}
			onOpenChange={setOpen}
			// Once it has gone: emptied sooner, it would change size as it leaves.
			onOpenChangeComplete={(opened) => !opened && setEditing(false)}
		>
			<PopoverTrigger render={<button type="button" {...trigger} {...tourTarget("smart-name")} />}>
				{children}
			</PopoverTrigger>
			<GrowPopup
				overlap={40}
				align="start"
				title={editing ? "Name templates" : "Naming"}
				className={cn("p-1.5", editing ? "w-[34rem] p-3" : "w-96")}
			>
				{editing ? (
					<NameTemplates onDone={() => setEditing(false)} />
				) : (
					<>
						<div role="radiogroup" aria-label="Naming" className="space-y-0.5">
							{choices.map((c) => (
								<NamingChoice
									key={c.naming.kind === "template" ? c.naming.template : c.naming.kind}
									choice={c}
									checked={sameChoice(c.naming, naming)}
									onPick={() => choose(c.naming)}
								/>
							))}
						</div>
						<div className="mt-1.5 flex items-center justify-between gap-3 border-border/60 border-t px-2.5 pt-2.5 pb-1 text-sm">
							<span>Tag icons</span>
							<Switch
								label="Tag icons"
								checked={namingIcons(naming)}
								disabled={byHand}
								onChange={setIcons}
							/>
						</div>
						<FormFooter>
							<Button size="sm" variant="ghost" onClick={() => setEditing(true)}>
								Name templates…
							</Button>
							{byHand && (
								<Button size="sm" variant="outline" onClick={() => choose(GENERATED)}>
									Reset to generated
								</Button>
							)}
						</FormFooter>
					</>
				)}
			</GrowPopup>
		</Popover>
	);
}

function NamingChoice({
	choice,
	checked,
	onPick,
}: {
	choice: Choice;
	checked: boolean;
	onPick: () => void;
}) {
	return (
		// biome-ignore lint/a11y/useSemanticElements: a row with the name it would give, not a bare radio
		<button
			type="button"
			role="radio"
			aria-checked={checked}
			onClick={onPick}
			{...(choice.naming.kind === "template" ? tourTarget("name-template") : {})}
			className={cn(
				"flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left outline-none transition-colors hover:bg-muted focus-visible:bg-muted",
				checked && "bg-primary/10",
			)}
		>
			<Check aria-hidden className={cn("size-4 shrink-0 text-primary", !checked && "invisible")} />
			<span className="min-w-0 flex-1">
				<span className="block truncate font-medium text-sm">{choice.label}</span>
				{choice.gives !== null && (
					<span className="block truncate text-muted-foreground text-xs">{choice.gives}</span>
				)}
			</span>
		</button>
	);
}
