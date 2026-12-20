import type { ReactNode } from "react";
import { Launching } from "#/components/phone/launch-mark.tsx";
import { useDeviceQuery } from "#/lib/queries.ts";

/** Holds the app back until it knows what this device can do, which decides its frame and player. */
export function DeviceGate({ children }: { children: ReactNode }) {
	return useDeviceQuery().isPending ? <Launching /> : children;
}
