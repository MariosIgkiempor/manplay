import type { PerformState } from "#/lib/api.ts";
import {
	createDdjMapping,
	DDJ_NAMES,
	type DdjAction,
	type DdjModel,
	greeting,
	keepAliveMs,
	type LitBy,
	lightChanges,
	modelOfPort,
} from "./ddj-midi.ts";

/**
 * A real DDJ-400 or DDJ-FLX4 on the visitor's computer, through the browser's MIDI, playing the
 * made-up engine: its messages become the engine's controls, and its lights follow the decks.
 * The website's demo asks for it when the visitor says they have one plugged in.
 */

/** How asking for the controller ended. */
export type ControllerAnswer =
	/** One is plugged in and now plays the decks. */
	| "connected"
	/** The browser may use MIDI, and no controller the app knows is plugged in; one plugged in later is taken. */
	| "none"
	/** The visitor, or the browser's settings, said no. */
	| "refused"
	/** This browser has no MIDI. */
	| "unsupported";

/** What the page is told as the controller is used, plugged in and pulled out. */
export interface ControllerSinks {
	action: (action: DdjAction) => void;
	/** The controller's name once it plays the decks; null once it is gone. */
	plugged: (name: string | null) => void;
}

export interface WebController {
	/** Asks the browser for MIDI; the browser asks the visitor the first time. */
	ask: () => Promise<ControllerAnswer>;
	/** Asks only when the visitor has said yes before, so nothing is asked unprompted. */
	askIfAllowed: () => Promise<void>;
	/** Sets the controller's lights to how the decks stand. */
	show: (state: PerformState) => void;
}

/** The controller being listened to. */
interface Connected {
	input: MIDIInput;
	output: MIDIOutput | null;
	stayAwake: ReturnType<typeof setInterval> | null;
	/** The moment its lights were last set to; null when they have to be sent whole. */
	shown: LitBy | null;
}

/** The browser's MIDI, or undefined where there is none (Safari). */
type AskForMidi = ((options?: MIDIOptions) => Promise<MIDIAccess>) | undefined;

function firstController(access: MIDIAccess): { input: MIDIInput; model: DdjModel } | null {
	for (const input of access.inputs.values()) {
		const model = modelOfPort(input.name ?? "");
		if (model !== null && input.state === "connected") {
			return { input, model };
		}
	}
	return null;
}

function outputOf(access: MIDIAccess, model: DdjModel): MIDIOutput | null {
	for (const output of access.outputs.values()) {
		if (modelOfPort(output.name ?? "") === model && output.state === "connected") {
			return output;
		}
	}
	return null;
}

export function createWebController(
	sinks: ControllerSinks,
	askForMidi: AskForMidi = navigator.requestMIDIAccess?.bind(navigator),
): WebController {
	let access: MIDIAccess | null = null;
	let connected: Connected | null = null;

	const letGo = () => {
		if (connected === null) {
			return;
		}
		connected.input.onmidimessage = null;
		if (connected.stayAwake !== null) {
			clearInterval(connected.stayAwake);
		}
		connected = null;
		sinks.plugged(null);
	};

	/** Takes the first controller plugged in, or lets go of one that was pulled out. */
	const lookForOne = (): boolean => {
		if (access === null) {
			return false;
		}
		const found = firstController(access);
		if (found === null || found.input !== connected?.input) {
			letGo();
		}
		if (found === null || connected !== null) {
			return connected !== null;
		}
		const { input, model } = found;
		const output = outputOf(access, model);
		const mapping = createDdjMapping(model);
		input.onmidimessage = (event) => {
			const action = event.data === null ? null : mapping.read(event.data);
			if (action !== null) {
				sinks.action(action);
			}
		};
		const greet = () => output?.send(greeting(model));
		greet();
		const every = keepAliveMs(model);
		connected = {
			input,
			output,
			stayAwake: every === null ? null : setInterval(greet, every),
			shown: null,
		};
		sinks.plugged(DDJ_NAMES[model]);
		return true;
	};

	const ask = async (): Promise<ControllerAnswer> => {
		if (askForMidi === undefined) {
			return "unsupported";
		}
		if (access === null) {
			try {
				// System messages are how the controller is asked where its knobs stand.
				access = await askForMidi({ sysex: true });
			} catch {
				return "refused";
			}
			access.onstatechange = () => lookForOne();
		}
		return lookForOne() ? "connected" : "none";
	};

	return {
		ask,
		askIfAllowed: async () => {
			try {
				const allowed = await navigator.permissions.query({
					name: "midi",
					sysex: true,
				} as PermissionDescriptor);
				if (allowed.state === "granted") {
					await ask();
				}
			} catch {
				// A browser that cannot say whether MIDI is allowed is asked only when the visitor asks.
			}
		},
		show: (state) => {
			if (connected === null || connected.output === null) {
				return;
			}
			for (const message of lightChanges(connected.shown, state)) {
				connected.output.send(message);
			}
			connected.shown = state;
		},
	};
}
