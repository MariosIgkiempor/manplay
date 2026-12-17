import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { useEffect } from "react";
import { FieldRow, FrameSection } from "#/components/frame.tsx";
import { Button } from "#/components/ui/button.tsx";
import { useDevice } from "#/lib/queries.ts";
import {
	type LaunchBuild,
	opensOnLaunch,
	setTutorialDismissed,
	useTutorialProgress,
} from "#/lib/tutorial.ts";
import { inTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { useLibraryFacts } from "#/lib/use-library-facts.ts";

const LAUNCH_BUILD: LaunchBuild = import.meta.env.MODE === "demo" ? "demo" : "app";

/** Set once the launch has been looked at, so the tutorial opens at most once per run. */
let launchSeen = false;

/**
 * Opens Getting started on a first launch, while the library has no songs and the tutorial was
 * not hidden. Only from the Library page, so a deep link (the website demo's stops) is kept.
 */
export function TutorialLaunch() {
	const facts = useLibraryFacts();
	const progress = useTutorialProgress();
	const navigate = useNavigate();
	const path = useRouterState({ select: (state) => state.location.pathname });
	// The tutorial is about a music folder, which a device that streams its songs does not have.
	const { songs } = useDevice();
	useEffect(() => {
		if (songs === "streamed" || launchSeen || facts === null || inTutorialSandbox()) {
			return;
		}
		launchSeen = true;
		if (path === "/" && opensOnLaunch(facts, progress, LAUNCH_BUILD)) {
			void navigate({ to: "/getting-started", replace: true });
		}
	}, [facts, progress, path, navigate, songs]);
	return null;
}

/** Opens Getting started again, showing it in the sidebar again if it was hidden. */
export function useOpenTutorial(): () => void {
	const navigate = useNavigate();
	return () => {
		setTutorialDismissed(false);
		void navigate({ to: "/getting-started" });
	};
}

/** Whether the sidebar shows Getting started: until it is hidden, and never inside the tutorial. */
export function useTutorialShown(): boolean {
	return !useTutorialProgress().dismissed && !inTutorialSandbox();
}

/** The tutorial's place in Settings → About, to open it again after hiding it. */
export function TutorialSetting() {
	const open = useOpenTutorial();
	return (
		<FrameSection title="Getting started">
			<FieldRow
				label="The tutorial"
				description="From scattered files to a library ready for the booth."
				align="center"
			>
				<Button variant="outline" onClick={open}>
					<Compass />
					Open
				</Button>
			</FieldRow>
		</FrameSection>
	);
}
