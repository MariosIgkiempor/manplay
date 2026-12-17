import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createRootRoute, HeadContent, Scripts } from "@tanstack/react-router";
import { type ReactNode, useState } from "react";
import { Shell } from "#/components/app-shell.tsx";
import { AutoRefresh } from "#/components/auto-refresh.tsx";
import { DeviceGate } from "#/components/device-gate.tsx";
import { NewerLibraryGate } from "#/components/newer-library-gate.tsx";
import { FolderLibraryWatch } from "#/components/shared-library.tsx";
import { StatusBarHost, StatusScopeProvider } from "#/components/status-bar.tsx";
import { StatusNotices } from "#/components/status-notices.tsx";
import { SyncScanEvents } from "#/components/sync-scan-events.tsx";
import { TutorialCrossing } from "#/components/tutorial-crossing.tsx";
import { TutorialLaunch } from "#/components/tutorial-entries.tsx";
import { TutorialSandboxLayer } from "#/components/tutorial-layer.tsx";
import { StatusSlotContext } from "#/context/detail-context.ts";
import { DetailProvider } from "#/context/detail-provider.tsx";
import { JobsProvider } from "#/context/jobs-provider.tsx";
import { PlayerProvider } from "#/context/player-provider.tsx";
import { SaveSlotContext } from "#/context/status-context.ts";
import { SyncActionsProvider } from "#/context/sync-actions-provider.tsx";
import { SyncProgressProvider } from "#/context/sync-progress-provider.tsx";
import { UndoProvider } from "#/context/undo-provider.tsx";
import { themeBootScript } from "#/lib/theme.ts";
import { usePhoneLayout } from "#/lib/use-phone-layout.ts";
import { useAppliedTheme } from "#/lib/use-theme.ts";
import appCss from "../styles.css?url";

// Reads go to the app's own backend: one quick retry rides out a passing lock on the database,
// and a read that really fails shows in a moment instead of after three slow retries.
const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: 1, retryDelay: 300 } },
});

export const Route = createRootRoute({
	head: () => ({
		meta: [
			{ charSet: "utf-8" },
			{ name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
			{ title: "manplay" },
		],
		links: [{ rel: "stylesheet", href: appCss }],
		scripts: [{ children: themeBootScript() }],
	}),
	shellComponent: RootDocument,
});

function RootDocument({ children }: { children: ReactNode }) {
	const [statusSlot, setStatusSlot] = useState<HTMLElement | null>(null);
	const [saveSlot, setSaveSlot] = useState<HTMLElement | null>(null);
	useAppliedTheme();
	const phone = usePhoneLayout();
	return (
		// The theme class and colour are set by the head's boot script before the first paint, and
		// kept by `useAppliedTheme`, so React leaves them alone.
		<html lang="en" suppressHydrationWarning>
			<head>
				<HeadContent />
			</head>
			<body className="flex h-screen flex-col overflow-hidden bg-canvas">
				<QueryClientProvider client={queryClient}>
					<DeviceGate>
						<NewerLibraryGate>
							<PlayerProvider>
								<SyncProgressProvider>
									<JobsProvider>
										<UndoProvider>
											<DetailProvider>
												<SyncActionsProvider>
													<StatusScopeProvider>
														<StatusSlotContext.Provider value={statusSlot}>
															<SaveSlotContext.Provider value={saveSlot}>
																<AutoRefresh />
																<SyncScanEvents />
																<FolderLibraryWatch />
																<TutorialLaunch />
																<TutorialSandboxLayer />
																<TutorialCrossing />
																<Shell>{children}</Shell>
																{!phone && (
																	<StatusBarHost
																		setSlot={setStatusSlot}
																		setSaveSlot={setSaveSlot}
																		notices={<StatusNotices />}
																	/>
																)}
															</SaveSlotContext.Provider>
														</StatusSlotContext.Provider>
													</StatusScopeProvider>
												</SyncActionsProvider>
											</DetailProvider>
										</UndoProvider>
									</JobsProvider>
								</SyncProgressProvider>
							</PlayerProvider>
						</NewerLibraryGate>
					</DeviceGate>
				</QueryClientProvider>
				<Scripts />
			</body>
		</html>
	);
}
