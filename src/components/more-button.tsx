import { Ellipsis } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "#/components/ui/button.tsx";

/**
 * Opens the right-click menu of whatever it sits in, for a finger, which has no right button (a
 * long press opens it too).
 */
export function MoreButton({
	label,
	icon = <Ellipsis />,
	className = "size-11 text-muted-foreground",
}: {
	label: string;
	icon?: ReactNode;
	className?: string;
}) {
	return (
		<Button
			variant="ghost"
			aria-label={label}
			aria-haspopup="menu"
			className={className}
			onDoubleClick={(e) => e.stopPropagation()}
			onClick={(e) => {
				e.stopPropagation();
				const { left, bottom } = e.currentTarget.getBoundingClientRect();
				e.currentTarget.dispatchEvent(
					new MouseEvent("contextmenu", {
						bubbles: true,
						cancelable: true,
						clientX: left,
						clientY: bottom,
					}),
				);
			}}
		>
			{icon}
		</Button>
	);
}
