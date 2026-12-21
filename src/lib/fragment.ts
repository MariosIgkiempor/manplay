import * as React from "react";

/**
 * Whether an element's type is a fragment, whose children stand in its place. For components that
 * read their parts from `children`, so parts given under one condition (`<>…</>`) still count.
 */
export function isFragment(type: unknown): boolean {
	return type === React.Fragment;
}
