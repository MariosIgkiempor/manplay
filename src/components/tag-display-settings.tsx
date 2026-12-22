import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Select } from "#/components/ui/select.tsx";
import { useDevice } from "#/lib/queries.ts";
import {
	DEFAULT_TAG_DISPLAYS,
	displayIn,
	resetTagDisplays,
	setTagDisplay,
	TAG_DISPLAY_LABELS,
	TAG_DISPLAYS,
	TAG_SECTIONS,
	type TagDisplay,
	tagSectionsOn,
	useTagDisplays,
} from "#/lib/tag-display.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";

const isDisplay = (value: string): value is TagDisplay =>
	(TAG_DISPLAYS as readonly string[]).includes(value);

/** How tags are shown in each part of the app, on this computer, and back to how they come. */
export function TagDisplaySettings() {
	const displays = useTagDisplays();
	const layout = usePhoneLayout() ? "phone" : "wide";
	const options = TAG_DISPLAYS.filter((display) => displayIn(layout, display) === display).map(
		(display) => ({ value: display, label: TAG_DISPLAY_LABELS[display] }),
	);
	const sections = tagSectionsOn(useDevice().songs);
	const changed = sections.some((s) => displays[s] !== DEFAULT_TAG_DISPLAYS[s]);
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
			{sections.map((section) => (
				<FieldRow key={section} label={TAG_SECTIONS[section].label} align="center">
					<Select
						label={`Tags in ${TAG_SECTIONS[section].label.toLowerCase()}`}
						value={displayIn(layout, displays[section])}
						options={options}
						onChange={(value) => isDisplay(value) && setTagDisplay(section, value)}
						className="w-36"
					/>
				</FieldRow>
			))}
		</Group>
	);
}
