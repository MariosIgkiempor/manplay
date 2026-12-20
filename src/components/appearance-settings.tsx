import { Monitor, Moon, Sun } from "lucide-react";
import type { ComponentType } from "react";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { SegmentedPill } from "#/components/view-toggle.tsx";
import { THEME_LABELS, type ThemeChoice } from "#/lib/theme.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { setThemeChoice, useThemeChoice } from "#/lib/use-theme.ts";

const OPTIONS: {
	choice: ThemeChoice;
	icon: ComponentType<{ className?: string }>;
}[] = [
	{ choice: "light", icon: Sun },
	{ choice: "dark", icon: Moon },
	{ choice: "system", icon: Monitor },
];

/** Light, dark, or following the OS. Kept on this device, not with the library. */
export function AppearanceSettings() {
	const choice = useThemeChoice();
	if (usePhoneLayout()) {
		return (
			<Group>
				<FieldRow label="Theme" description="System follows this phone's light or dark setting.">
					<SegmentedPill
						label="Theme"
						value={choice}
						onChange={setThemeChoice}
						items={OPTIONS.map((o) => ({ value: o.choice, label: THEME_LABELS[o.choice] }))}
					/>
				</FieldRow>
			</Group>
		);
	}
	return (
		<Group title="Appearance" description="Kept on this computer">
			<FieldRow
				label="Theme"
				description={
					<Facts label="System follows your computer's light or dark setting as it changes.">
						<Fact tone="changed">System follows your computer</Fact>
					</Facts>
				}
				align="center"
			>
				<fieldset className="inline-flex overflow-clip rounded-lg border text-sm">
					<legend className="sr-only">Theme</legend>
					{OPTIONS.map((o) => (
						<button
							key={o.choice}
							type="button"
							aria-pressed={choice === o.choice}
							onClick={() => setThemeChoice(o.choice)}
							className="flex items-center gap-1.5 border-l px-3 py-1.5 font-medium text-muted-foreground outline-none first:border-l-0 hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-muted aria-pressed:text-foreground [&_svg]:size-4"
						>
							<o.icon />
							{THEME_LABELS[o.choice]}
						</button>
					))}
				</fieldset>
			</FieldRow>
		</Group>
	);
}
