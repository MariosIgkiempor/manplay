import {
	type InvokeArgs,
	type InvokeOptions,
	convertFileSrc as tauriConvertFileSrc,
	invoke as tauriInvoke,
} from "@tauri-apps/api/core";
import { type EventCallback, listen as tauriListen, type UnlistenFn } from "@tauri-apps/api/event";

/**
 * What the app asks of its backend: commands, events and file URLs. Normally Tauri's. The
 * tutorial's sandbox puts a made-up one here instead, because inside the desktop app Tauri's own
 * IPC functions are read-only and cannot be replaced the way a plain browser's can.
 */
export interface Backend {
	invoke: (command: string, args?: InvokeArgs, options?: InvokeOptions) => Promise<unknown>;
	listen: (event: string, handler: EventCallback<unknown>) => Promise<UnlistenFn>;
	convertFileSrc: (path: string, protocol?: string) => string;
}

const TAURI_BACKEND: Backend = {
	invoke: (...call) => tauriInvoke(...call),
	listen: (...subscription) => tauriListen(...subscription),
	convertFileSrc: (...file) => tauriConvertFileSrc(...file),
};

let currentBackend: Backend = TAURI_BACKEND;

/** Runs the app on `backend` from now on. Called before the app starts. */
export function replaceBackend(backend: Backend) {
	currentBackend = backend;
}

export function invoke<Result = unknown>(
	...call: [command: string, args?: InvokeArgs, options?: InvokeOptions]
): Promise<Result> {
	return currentBackend.invoke(...call) as Promise<Result>;
}

export function listen<Payload>(
	event: string,
	handler: EventCallback<Payload>,
): Promise<UnlistenFn> {
	return currentBackend.listen(event, handler as EventCallback<unknown>);
}

export function convertFileSrc(path: string, protocol?: string): string {
	return currentBackend.convertFileSrc(path, protocol);
}
