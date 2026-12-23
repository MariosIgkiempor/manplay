/** On a row whose items are drawn short, for `group-data-tight/…` classes in them. */
const TIGHT_ATTRIBUTE = "data-tight";

/**
 * A ref for a row that marks it `data-tight` while its items, drawn in full, are wider than the
 * room its parent has for it. It looks before a list's motion does (`useListMotion` on
 * something around it: a child's ref comes first), so what slides is where the items end up.
 */
export function tightenToFit(row: HTMLElement | null): (() => void) | undefined {
	const parent = row?.parentElement;
	if (!(row && parent)) {
		return undefined;
	}
	const fit = () => {
		row.removeAttribute(TIGHT_ATTRIBUTE);
		const { width, flexShrink } = row.style;
		Object.assign(row.style, { width: "max-content", flexShrink: "0" });
		row.toggleAttribute(TIGHT_ATTRIBUTE, parent.scrollWidth > parent.clientWidth);
		Object.assign(row.style, { width, flexShrink });
	};
	fit();
	const changes = new MutationObserver(fit);
	changes.observe(parent, { childList: true, characterData: true, subtree: true });
	const resizes = new ResizeObserver(fit);
	resizes.observe(parent);
	return () => {
		changes.disconnect();
		resizes.disconnect();
	};
}
