/**
 * The type scale every screen shares. A screen's title is set like the wordmark (wide and heavy);
 * group titles are a step narrower; panel titles name what a slide-over shows; section titles
 * split a panel into parts; labels name a single value. Headings over lists of places (the
 * sidebar's sections) and over a chart or a sleeve are small capitals in the mono face, and so are
 * the captions under a deck's figures (BPM, key), a step smaller.
 */
export const typeScale = {
	screenTitle: "font-extrabold text-2xl leading-none tracking-[-0.035em] [font-stretch:125%]",
	groupTitle: "font-bold text-md tracking-[-0.01em] [font-stretch:115%]",
	panelTitle: "font-semibold text-xl tracking-tight",
	sectionTitle: "font-semibold text-sm",
	label: "font-medium text-muted-foreground text-xs",
	description: "text-muted-foreground text-sm text-pretty",
	eyebrow: "font-mono text-[0.65625rem] text-muted-foreground uppercase tracking-[0.12em]",
	figureCaption: "font-mono text-3xs text-muted-foreground uppercase tracking-[0.12em]",
} as const;
