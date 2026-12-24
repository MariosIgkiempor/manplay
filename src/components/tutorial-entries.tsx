import { useNavigate, useRouterState } from "@tanstack/react-router";
import { Compass } from "lucide-react";
import { useCallback, useEffect } from "react";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import {
	type LaunchBuild,
	opensOnLaunch,
	setTutorialDismissed,
	useTutorialProgress,
} from "#/lib/tutorial.ts";
import { inTutorialSandbox } from "#/lib/tutorial-sandbox.ts";
import { useLibraryFacts } from "#/lib/use-library-facts.ts";
import { useTutorial } from "#/lib/use-tutorial.ts";

const LAUNCH_BUILD: LaunchBuild = import.meta.env.MODE === "demo" ? "demo" : "app";

/** Set once the launch has been looked at, so the tutorial opens at most once per run. */
let launchSeen = false;

/**
 * Opens Getting started on a first launch, while the library has no songs and the tutorial was
 * not hidden. Only from the Library page, so a deep link is kept.
 */
export function TutorialLaunch() {
	const facts = useLibraryFacts();
	const progress = useTutorialProgress();
	const navigate = useNavigate();
	const path = useRouterState({ select: (state) => state.location.pathname });
	const tutorial = useTutorial();
	// A phone's own first launch asks for the library, and offers the tutorial there (`PhoneSetup`).
	const opens = tutorial?.device === "computer" || (tutorial !== null && LAUNCH_BUILD === "demo");
	useEffect(() => {
		if (!opens || launchSeen || facts === null || inTutorialSandbox()) {
			return;
		}
		launchSeen = true;
		if (path === "/" && opensOnLaunch(facts, progress, LAUNCH_BUILD)) {
			void navigate({ to: "/getting-started", replace: true, state: { phoneOwnTab: true } });
		}
	}, [facts, progress, path, navigate, opens]);
	return null;
}

/** Opens Getting started again, showing it in the sidebar again if it was hidden. */
export function useOpenTutorial(): () => void {
	const navigate = useNavigate();
	return useCallback(() => {
		setTutorialDismissed(false);
		void navigate({ to: "/getting-started" });
	}, [navigate]);
}

/**
 * Whether the sidebar (More on a phone) shows Getting started: until it is hidden, never inside the
 * tutorial, and only on a device that has one.
 */
export function useTutorialShown(): boolean {
	const { dismissed } = useTutorialProgress();
	return useTutorial() !== null && !dismissed && !inTutorialSandbox();
}

/** The tutorial's place in Settings → About, to open it again after hiding it. */
export function TutorialSetting() {
	const open = useOpenTutorial();
	if (useTutorial() === null) {
		return null;
	}
	return (
		<Group title="Getting started" titleHidden>
			<FieldRow label="Getting started" align="center">
				<Button variant="outline" size="sm" onClick={open}>
					<Compass />
					Open
				</Button>
			</FieldRow>
		</Group>
	);
}
