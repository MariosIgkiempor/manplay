import { QueryClient } from "@tanstack/react-query";

/**
 * What the app has read from its own backend. One quick retry rides out a passing lock on the
 * database, and a read that really fails shows in a moment instead of after three slow retries.
 */
export const queryClient = new QueryClient({
	defaultOptions: { queries: { retry: 1, retryDelay: 300 } },
});
