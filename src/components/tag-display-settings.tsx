import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Select } from "#/components/ui/select.tsx";
import {
	DEFAULT_TAG_DISPLAYS,
	resetTagDisplays,
	setTagDisplay,
	TAG_DISPLAY_LABELS,
	TAG_DISPLAYS,
	TAG_SECTION_IDS,
	TAG_SECTIONS,
	type TagDisplay,
	useTagDisplays,
} from "#/lib/tag-display.ts";

const OPTIONS = TAG_DISPLAYS.map((display) => ({
	value: display,
	label: TAG_DISPLAY_LABELS[display],
}));

const isDisplay = (value: string): value is TagDisplay =>
	(TAG_DISPLAYS as readonly string[]).includes(value);

/** How tags are shown in each part of the app, on this computer, and back to how they come. */
export function TagDisplaySettings() {
	const displays = useTagDisplays();
	const changed = TAG_SECTION_IDS.some((s) => displays[s] !== DEFAULT_TAG_DISPLAYS[s]);
	return (
		<Group
			title="Tags"
			action={
				changed && (
					<Button size="sm" variant="outline" onClick={resetTagDisplays}>
						Reset
					</Button>
				)
			}
		>
			{TAG_SECTION_IDS.map((section) => (
				<FieldRow key={section} label={TAG_SECTIONS[section].label} align="center">
					<Select
						label={`Tags in ${TAG_SECTIONS[section].label.toLowerCase()}`}
						value={displays[section]}
						options={OPTIONS}
						onChange={(value) => isDisplay(value) && setTagDisplay(section, value)}
						className="w-36"
					/>
				</FieldRow>
			))}
		</Group>
	);
}
