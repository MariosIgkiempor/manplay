import { Component, type ReactNode } from "react";

interface Props {
	/** A commit in which any of these changed is one to hear of. */
	on: readonly unknown[];
	/** Before it: the page still shows what it did. */
	before: () => void;
	/** After it: the page has changed and nothing has been painted yet. */
	after: () => void;
	children: ReactNode;
}

const differ = (a: readonly unknown[], b: readonly unknown[]) =>
	a.some((value, i) => value !== b[i]);

/**
 * Calls back on both sides of a commit, for moving what a commit replaces: the old screen is
 * copied before it goes and the new one placed before it shows. A class, since only
 * `getSnapshotBeforeUpdate` runs while the old screen is still there.
 */
export class CommitWatch extends Component<Props> {
	override getSnapshotBeforeUpdate(before: Props) {
		if (differ(before.on, this.props.on)) {
			this.props.before();
		}
		return null;
	}

	override componentDidUpdate(before: Props) {
		if (differ(before.on, this.props.on)) {
			this.props.after();
		}
	}

	override render() {
		return this.props.children;
	}
}
