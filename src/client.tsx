import { StartClient } from "@tanstack/react-start/client";
// biome-ignore lint/correctness/noUnresolvedImports: react exports StrictMode; Biome cannot see it.
import { StrictMode, startTransition } from "react";
import { hydrateRoot } from "react-dom/client";
import { tutorialSandboxStart } from "#/lib/tutorial-sandbox.ts";
import { replaceStorage, sandboxStorage } from "#/lib/tutorial-storage.ts";

// `vite --mode harness` runs the app in a plain browser against a fake backend, for agents
// (docs/harness.md); `--mode demo` is the same, built for the website (`bun run build:demo`). The
// tutorial runs on the same fake backend, so the real library is never touched while it builds a
// made-up one.
if (import.meta.env.MODE === "demo") {
	const { keepPhoneStorageApart, madeUpDevice } = await import("#/harness/demo-frames.ts");
	keepPhoneStorageApart();
	if (madeUpDevice() === "iphone") {
		const { pointWithFinger } = await import("#/harness/demo-finger.ts");
		pointWithFinger();
	}
}
const tutorialStart = tutorialSandboxStart();
const FAKE_BACKEND_MODES: readonly string[] = ["harness", "demo"];
if (FAKE_BACKEND_MODES.includes(import.meta.env.MODE) || tutorialStart !== null) {
	const { installFakeBackend } = await import("#/harness/install.ts");
	installFakeBackend(tutorialStart ?? undefined);
}
if (tutorialStart !== null) {
	replaceStorage("localStorage", sandboxStorage);
}

startTransition(() => {
	hydrateRoot(
		document,
		<StrictMode>
			<StartClient />
		</StrictMode>,
	);
});
