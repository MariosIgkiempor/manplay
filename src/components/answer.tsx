import { Check, Trash2 } from "lucide-react";
import { createContext, type ReactNode, useContext } from "react";
import { Button } from "#/components/ui/button.tsx";
import { ButtonGroup } from "#/components/ui/button-group.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { cn } from "#/lib/utils.ts";

/** The question a press asks before it does anything: its action in a few words, and what follows. */
interface Ask {
	label: string;
	consequence?: ReactNode;
}

interface AnswerProps {
	/** The answer in a word or two, on hover. */
	hint: string;
	/** The answer in full for a screen reader, such as "Keep “Festival tool 1” for everyone". */
	label?: string;
	onPress: () => void;
	/** Asks first, turning into the question. */
	ask?: Ask | undefined;
	disabled?: boolean;
}

/** One answer as an icon; `children` is the icon. */
function AnswerButton({
	hint,
	label = hint,
	onPress,
	ask,
	disabled = false,
	destructive = false,
	children,
}: AnswerProps & { destructive?: boolean; children: ReactNode }) {
	const button = {
		variant: "outline" as const,
		size: "icon-xs" as const,
		"aria-label": label,
		"data-hint": hint,
		disabled,
		className: cn("[&_svg]:size-3.5", destructive && "hover:text-destructive"),
		children,
	};
	if (ask === undefined) {
		return <Button {...button} onClick={onPress} />;
	}
	return (
		<ConfirmButton
			{...button}
			confirmLabel={ask.label}
			consequence={ask.consequence}
			destructive={destructive}
			onConfirm={onPress}
		/>
	);
}

/** Keep it: a check. */
function AnswerKeep(props: AnswerProps) {
	return (
		<AnswerButton {...props}>
			<Check />
		</AnswerButton>
	);
}

/** Let it go: a bin, red under the pointer. */
function AnswerGo(props: AnswerProps) {
	return (
		<AnswerButton {...props} destructive>
			<Trash2 />
		</AnswerButton>
	);
}

/**
 * The answers to a question about one row, as joined icon buttons, each saying its words on
 * hover: `<Answer label="…"><Answer.Keep hint="Keep" onPress={…} /><Answer.Go hint="Remove"
 * onPress={…} /></Answer>`. `Answer.Button` takes any other icon, such as Restore's.
 */
export function Answer({ label, children }: { label: string; children: ReactNode }) {
	return (
		<ButtonGroup size="xs" label={label}>
			{children}
		</ButtonGroup>
	);
}

Answer.Keep = AnswerKeep;
Answer.Go = AnswerGo;
Answer.Button = AnswerButton;

const PickContext = createContext<{
	value: string | undefined;
	onPick: (value: string) => void;
} | null>(null);

/** One side of a `Pick`; `children` say what it is ("MacBook · 8"). */
function PickSide({
	value,
	hint,
	disabled = false,
	children,
}: {
	value: string;
	hint?: string;
	disabled?: boolean;
	children: ReactNode;
}) {
	const pick = useContext(PickContext);
	if (pick === null) {
		throw new Error("Pick.Side goes inside <Pick>");
	}
	const chosen = pick.value === value;
	return (
		<Button
			variant={chosen ? "default" : "outline"}
			size="sm"
			aria-pressed={pick.value === undefined ? undefined : chosen}
			data-hint={hint}
			disabled={disabled}
			className="min-h-7 min-w-0 shrink whitespace-normal text-left"
			onClick={() => pick.onPick(value)}
		>
			{children}
		</Button>
	);
}

/**
 * Named sides joined into one control, one pressed to choose it: `<Pick label="Cues"
 * onPick={…}><Pick.Side value="here">MacBook · 8</Pick.Side>…</Pick>`. With `value` the chosen
 * side stays filled; without, each side is an answer that acts at once.
 */
export function Pick<T extends string>({
	label,
	value,
	onPick,
	className,
	children,
}: {
	label: string;
	value?: T | undefined;
	onPick: (value: T) => void;
	className?: string;
	children: ReactNode;
}) {
	return (
		<ButtonGroup size="fit" label={label} className={cn("max-w-full shrink", className)}>
			<PickContext.Provider
				// The sides' values are the `T`s this Pick was given as children.
				value={{ value, onPick: (side) => onPick(side as T) }}
			>
				{children}
			</PickContext.Provider>
		</ButtonGroup>
	);
}

Pick.Side = PickSide;
