import { describe, expect, it, vi } from "vitest";
import type { PerformState } from "#/lib/api.ts";
import { type DdjAction, ddjLights, greeting } from "./ddj-midi.ts";
import { createPerformSimulator, DDJ_400 } from "./fake-perform.ts";
import { createWebController } from "./web-controller.ts";

/** A MIDI port as the browser hands it over: only what the controller's code touches. */
function port(name: string) {
	return {
		name,
		state: "connected" as MIDIPortDeviceState,
		onmidimessage: null as ((event: { data: Uint8Array | null }) => void) | null,
		sent: [] as number[][],
		send(bytes: Iterable<number>) {
			this.sent.push([...bytes]);
		},
	};
}

type Port = ReturnType<typeof port>;

/** The browser's MIDI with these ports plugged in. */
function midiWith(inputs: Port[], outputs: Port[]) {
	const access = {
		inputs: new Map(inputs.map((input) => [input.name, input])),
		outputs: new Map(outputs.map((output) => [output.name, output])),
		onstatechange: null as (() => void) | null,
	};
	return { access, ask: () => Promise.resolve(access as unknown as MIDIAccess) };
}

function listening() {
	const actions: DdjAction[] = [];
	const plugged: (string | null)[] = [];
	return {
		actions,
		plugged,
		sinks: {
			action: (action: DdjAction) => actions.push(action),
			plugged: (name: string | null) => plugged.push(name),
		},
	};
}

function playingState(): PerformState {
	const sim = createPerformSimulator(DDJ_400);
	return sim.state();
}

describe("a real controller through the browser's MIDI", () => {
	it("says so when the browser has no MIDI", async () => {
		const { sinks } = listening();
		expect(await createWebController(sinks, undefined).ask()).toBe("unsupported");
	});

	it("says so when the visitor refuses", async () => {
		const { sinks } = listening();
		const refuse = () => Promise.reject(new DOMException("no", "NotAllowedError"));
		expect(await createWebController(sinks, refuse).ask()).toBe("refused");
	});

	it("finds no controller among other MIDI ports, and takes one plugged in later", async () => {
		const { sinks, plugged } = listening();
		const midi = midiWith([port("IAC Driver Bus 1")], []);
		const controller = createWebController(sinks, midi.ask);
		expect(await controller.ask()).toBe("none");
		expect(plugged).toEqual([]);

		midi.access.inputs.set("DDJ-400", port("DDJ-400"));
		midi.access.onstatechange?.();
		expect(plugged).toEqual(["DDJ-400"]);
	});

	it("greets the controller and reads its buttons into the decks' controls", async () => {
		const { sinks, actions, plugged } = listening();
		const input = port("DDJ-400");
		const output = port("DDJ-400");
		const controller = createWebController(sinks, midiWith([input], [output]).ask);

		expect(await controller.ask()).toBe("connected");
		expect(plugged).toEqual(["DDJ-400"]);
		expect(output.sent).toEqual([[...greeting("ddj400")]]);

		input.onmidimessage?.({ data: Uint8Array.of(0x90, 0x0b, 0x7f) });
		input.onmidimessage?.({ data: Uint8Array.of(0xb6, 0x40, 0x03) });
		input.onmidimessage?.({ data: Uint8Array.of(0xf8) });
		expect(actions).toEqual([
			{ control: { kind: "play", deck: "one" } },
			{ browse: { kind: "turn", steps: 3, fast: false } },
		]);
	});

	it("sets every light once, then only the ones that change", async () => {
		const { sinks } = listening();
		const output = port("DDJ-400");
		const controller = createWebController(sinks, midiWith([port("DDJ-400")], [output]).ask);
		await controller.ask();
		output.sent.length = 0;

		const state = playingState();
		controller.show(state);
		expect(output.sent).toEqual(ddjLights(state).map((message) => [...message]));

		output.sent.length = 0;
		controller.show(state);
		expect(output.sent).toEqual([]);
		controller.show({ ...state, effect: { ...state.effect, on: true } });
		expect(output.sent).toEqual([
			[0x94, 0x47, 0x7f],
			[0x94, 0x43, 0x7f],
		]);
	});

	it("keeps a DDJ-FLX4 awake, and stops when it is pulled out", async () => {
		vi.useFakeTimers();
		const { sinks, plugged } = listening();
		const input = port("DDJ-FLX4");
		const output = port("DDJ-FLX4");
		const midi = midiWith([input], [output]);
		await createWebController(sinks, midi.ask).ask();
		vi.advanceTimersByTime(450);
		expect(output.sent).toHaveLength(3);

		input.state = "disconnected";
		midi.access.onstatechange?.();
		vi.advanceTimersByTime(1000);
		expect(output.sent).toHaveLength(3);
		expect(plugged).toEqual(["DDJ-FLX4", null]);
		expect(input.onmidimessage).toBeNull();
		vi.useRealTimers();
	});
});
