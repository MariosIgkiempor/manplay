import type { ReactNode } from "react";
import { SheetHead } from "#/components/phone/bottom-sheet.tsx";
import { openPhoneMenu } from "#/lib/phone-menu.ts";

export interface SheetOption<T extends string> {
	value: T;
	label: string;
	icon?: ReactNode;
}

/** A button that shows what is picked (`children`) and lists the options in the phone's sheet. */
export function SheetPicker<T extends string>({
	id,
	label,
	value,
	options,
	onChange,
	children,
	...button
}: {
	id?: string | undefined;
	/** Its name, when no `<label htmlFor>` names it. */
	label?: string | undefined;
	value: T;
	options: readonly SheetOption<T>[];
	onChange: (value: T) => void;
	className: string;
	children: ReactNode;
}) {
	return (
		<button
			type="button"
			id={id}
			aria-label={label}
			aria-haspopup="menu"
			onClick={(e) => {
				const name = label ?? e.currentTarget.labels[0]?.textContent ?? "Choose";
				openPhoneMenu({
					kind: "entries",
					name,
					head: <SheetHead title={name} />,
					entries: options.map((o) => ({
						label: o.label,
						icon: o.icon,
						checked: o.value === value,
						onSelect: () => onChange(o.value),
					})),
				});
			}}
			{...button}
		>
			{children}
		</button>
	);
}
