import { type PointerEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Disc } from "#/components/vinyl/disc.tsx";
import { CUE_COLORS, type Cue } from "#/lib/cues.ts";
import { LEAVE_MOTION, popMotion, reducedMotion } from "#/lib/motion.ts";
import {
	ARM,
	armAngle,
	platterTurns,
	restingPlatter,
	stickerAngle,
	TURN,
	turnedRound,
	turnPlatter,
} from "#/lib/turntable.ts";
import { type SongHand, useScrub } from "#/lib/use-scrub.ts";
import { cn } from "#/lib/utils.ts";

type Seconds = number;

/** The least the tonearm is turned by, in degrees. */
const ARM_STEP = 0.05;

/**
 * A deck as a turntable seen from above, in place of its waveform: the song is a record with its
 * cover for a label, turning at the song's own speed, and the tonearm crosses it as the song
 * plays. The platter takes a moment to get to speed and to stop; a new song lifts the old record
 * off and drops its own on, with the arm out of the way meanwhile. The hot cues are stickers on
 * the label's rim, each at the top when the song is at its cue. Dragging the record round scratches.
 */
export function DeckTurntable({
	trackId,
	playing,
	moving,
	scratching,
	hand,
	position,
	length,
	cues,
}: {
	/** The song on the deck; null for an empty platter. */
	trackId: number | null;
	playing: boolean;
	/** The song moves, by itself or by hand. */
	moving: boolean;
	/** A hand moves it, here or on the controller. */
	scratching: boolean;
	hand: SongHand | undefined;
	/** Seconds; read every frame. */
	position: () => Seconds;
	length: Seconds;
	cues: readonly Cue[];
}) {
	// The record on the platter, and the one being lifted off it.
	const [shown, setShown] = useState(trackId);
	const [leaving, setLeaving] = useState<number | null>(null);
	// Loads counted, and the last whose record has landed: a second load while the first record
	// is still being swapped starts the wait again.
	const [loads, setLoads] = useState(0);
	const [landed, setLanded] = useState(0);
	const swapping = loads !== landed;
	if (shown !== trackId) {
		setShown(trackId);
		setLeaving(shown);
		setLoads(loads + 1);
	}
	useEffect(() => {
		const back = setTimeout(() => setLanded(loads), popMotion().duration + 160);
		return () => clearTimeout(back);
	}, [loads]);

	const platter = useRef<HTMLDivElement>(null);
	const arm = useRef<HTMLDivElement>(null);
	const latest = useRef({ position, moving, scratching, length, armOn: false });
	latest.current = {
		position,
		moving,
		scratching,
		length,
		armOn: shown !== null && !swapping,
	};
	const spin = useRef({ platter: restingPlatter(position()), at: 0, arm: Number.NaN, frame: 0 });
	// Each render (a play, a pause, a jump on a stopped deck) wakes the platter; it then turns every
	// frame until it is stopped and has run down.
	useEffect(() => {
		const state = spin.current;
		if (state.frame !== 0) {
			return;
		}
		state.at = performance.now();
		const step = (now: number) => {
			const { position: read, moving: on, length: whole, armOn } = latest.current;
			state.platter = turnPlatter(
				state.platter,
				read(),
				(now - state.at) / 1000,
				reducedMotion(),
				latest.current.scratching,
			);
			state.at = now;
			if (platter.current) {
				platter.current.style.rotate = `${(state.platter.angle % 360).toFixed(2)}deg`;
			}
			// The arm is moved only when it has somewhere to go, so its spring is left to settle.
			const angle = armAngle(armOn, state.platter.place, whole);
			if (arm.current && !(Math.abs(angle - state.arm) < ARM_STEP)) {
				state.arm = angle;
				arm.current.style.rotate = `${angle.toFixed(2)}deg`;
			}
			state.frame = platterTurns(state.platter, on) ? requestAnimationFrame(step) : 0;
		};
		state.frame = requestAnimationFrame(step);
	});
	useEffect(
		() => () => {
			cancelAnimationFrame(spin.current.frame);
			spin.current.frame = 0;
		},
		[],
	);

	const { scrubTo, letGo } = useScrub(hand);
	/** Where the pointer was last, and where it has put the song since it came on at `from`. */
	const drag = useRef<{ x: number; y: number; from: Seconds | null; to: Seconds } | null>(null);
	const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
		if (hand && e.button === 0) {
			e.currentTarget.setPointerCapture(e.pointerId);
			drag.current = { x: e.clientX, y: e.clientY, from: null, to: 0 };
		}
	};
	const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
		const d = drag.current;
		if (!d || (e.clientX === d.x && e.clientY === d.y)) {
			return;
		}
		if (d.from === null) {
			d.from = position();
			d.to = d.from;
		}
		const box = e.currentTarget.getBoundingClientRect();
		const centre = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
		const turned = turnedRound(centre, d, { x: e.clientX, y: e.clientY });
		d.to = Math.max(0, Math.min(length, d.to + turned / TURN));
		d.x = e.clientX;
		d.y = e.clientY;
		scrubTo(d.to, d.from);
	};

	return (
		<div className="absolute inset-0 grid place-items-center [container-type:size]">
			<div className="relative aspect-[4/3] w-[min(100cqw,133.33cqh)]">
				{/* The plinth. */}
				<div className="absolute inset-[2%] rounded-[4%] border border-foreground/12 bg-frame shadow-xs" />
				{/* The platter, with its strobe dots round the edge, and what is on it. */}
				<div
					ref={platter}
					onPointerDown={onPointerDown}
					onPointerMove={onPointerMove}
					onLostPointerCapture={() => {
						drag.current = null;
						letGo();
					}}
					className={cn(
						"absolute top-[6.67%] left-[5%] aspect-square w-[65%] rounded-full bg-foreground/10 will-change-[rotate]",
						hand && "cursor-grab touch-none active:cursor-grabbing",
					)}
				>
					<span className="absolute inset-0 rounded-full [background:repeating-conic-gradient(var(--foreground)_0_1.2deg,transparent_1.2deg_6deg)] [mask:radial-gradient(circle,transparent_67.5%,black_68%_70%,transparent_70.5%)] opacity-35" />
					<span className="absolute inset-[4%] rounded-full bg-foreground/[0.07]" />
					{leaving !== null && (
						<Record key={`gone-${leaving}`} trackId={leaving} onGone={() => setLeaving(null)} />
					)}
					{shown !== null && <Record key={shown} trackId={shown} cues={cues} />}
				</div>
				{/* Light on the lacquer, which stays put as the record turns under it. */}
				{shown !== null && (
					<span className="pointer-events-none absolute top-[9.27%] left-[6.95%] aspect-square w-[61.1%] rounded-full [background:conic-gradient(from_35deg,transparent_0_6%,white_11%,transparent_17%_50%,white_58%,transparent_66%)] [mask:radial-gradient(circle,transparent_31%,black_33%)] opacity-[0.09]" />
				)}
				<span className="absolute top-[48.5%] left-[36.37%] aspect-square w-[2.25%] rounded-full bg-muted-foreground shadow-xs" />
				{/* The tonearm: its pivot, its weight behind it, the tube and the headshell. */}
				<span className="absolute top-[14%] left-[81.75%] aspect-square w-[9%] rounded-full border border-foreground/15 bg-well" />
				<div
					ref={arm}
					className="pointer-events-none absolute top-[20%] left-[86.25%] h-[70%] w-[1.4%] origin-top -translate-x-1/2 transition-[rotate] motion-pop motion-reduce:transition-none"
					style={{ rotate: `${ARM.rest}deg` }}
				>
					<span className="absolute inset-0 rounded-full bg-muted-foreground" />
					<span className="absolute bottom-full left-1/2 h-[16%] w-[340%] -translate-x-1/2 translate-y-[30%] rounded-[25%] bg-foreground/70" />
					<span className="absolute bottom-0 left-1/2 h-[13%] w-[330%] origin-top -translate-x-1/2 rotate-[14deg] rounded-[18%] bg-foreground" />
				</div>
				{/* The light by the platter, on while it plays. */}
				<span className="absolute bottom-[7%] left-[6%] aspect-square w-[2%] rounded-full bg-foreground/15">
					<span
						className={cn(
							"absolute inset-0 rounded-full bg-primary shadow-[0_0_8px_var(--primary)] transition-opacity motion-leave",
							playing ? "opacity-100" : "opacity-0",
						)}
					/>
				</span>
			</div>
		</div>
	);
}

/**
 * One record on the platter. It drops on as it arrives; with `onGone` it is the one being lifted
 * off, and says when it has gone.
 */
function Record({
	trackId,
	cues = [],
	onGone,
}: {
	trackId: number;
	cues?: readonly Cue[];
	onGone?: () => void;
}) {
	const ref = useRef<HTMLDivElement>(null);
	const gone = useRef(onGone);
	gone.current = onGone;
	const lifted = onGone !== undefined;
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) {
			return;
		}
		if (reducedMotion()) {
			gone.current?.();
			return;
		}
		const up = { scale: 1.16, opacity: 0 };
		const down = { scale: 1, opacity: 1 };
		const move = lifted
			? element.animate([down, up], { ...LEAVE_MOTION, fill: "forwards" })
			: element.animate([up, down], popMotion());
		move.onfinish = () => gone.current?.();
		return () => move.cancel();
	}, [lifted]);
	return (
		<div ref={ref} className="absolute inset-[3%]">
			<Disc label={{ cover: trackId }} className="absolute inset-0 [--disc-cover:29%]" />
			{cues.map(
				(cue) =>
					cue.slot !== null && (
						<span
							key={cue.slot}
							className="absolute inset-[27%]"
							style={{ rotate: `${stickerAngle(cue.start)}deg` }}
						>
							<span
								className="absolute top-0 left-1/2 h-[9%] w-[5%] -translate-x-1/2 rounded-[30%] shadow-xs"
								style={{ background: cue.color || CUE_COLORS[0].hex }}
							/>
						</span>
					),
			)}
		</div>
	);
}
