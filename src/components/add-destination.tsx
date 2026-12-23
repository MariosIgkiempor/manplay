import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Monitor, RefreshCw, Smartphone } from "lucide-react";
import { useId, useState } from "react";
import { FolderBrowser } from "#/components/folder-browser.tsx";
import { FormFooter } from "#/components/form-frame.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { addR2Target, addSyncTarget, type Machine, tailscaleStatus } from "#/lib/api.ts";
import { PAGE_SIDES } from "#/lib/page-layout.ts";
import { tourTarget } from "#/lib/tutorial-script.ts";
import { cn } from "#/lib/utils.ts";

function MachineButton({
	machine,
	active,
	onClick,
}: {
	machine: Machine;
	active: boolean;
	onClick: () => void;
}) {
	const Icon = /ios|android/i.test(machine.os) ? Smartphone : Monitor;
	return (
		<button
			type="button"
			onClick={onClick}
			disabled={!machine.online}
			{...(machine.online && !machine.isSelf ? tourTarget("tailscale-machine") : {})}
			className={cn(
				"flex items-center gap-3 rounded-lg border px-3 py-2 text-left text-sm hover:bg-muted disabled:opacity-50",
				active && "border-primary bg-muted",
			)}
		>
			<Icon className="size-4 shrink-0 text-muted-foreground" />
			<span className="min-w-0 flex-1">
				<span className="block truncate max-sm:whitespace-normal max-sm:break-words">
					{machine.hostName}
					{machine.isSelf && " (this machine)"}
				</span>
				<span className="block text-muted-foreground text-xs">
					{machine.online ? machine.os : `Offline, ${machine.os}`}
				</span>
			</span>
		</button>
	);
}

const R2_FIELDS = [
	["account", "Account ID", "text", "In the Cloudflare dashboard, under R2", ""],
	["bucket", "Bucket", "text", "", ""],
	["prefix", "Folder in bucket", "text", "", "(bucket root)"],
	["keyId", "Access key ID", "text", "", ""],
	["secret", "Secret access key", "password", "", ""],
] as const;

/** What has been filled in for a new place, held by whoever shows the form so it outlives it. */
interface Draft<Value> {
	value: Value;
	onChange: (value: Value) => void;
}

export type R2Draft = Record<(typeof R2_FIELDS)[number][0], string>;
export interface TailscaleDraft {
	machine: string | null;
	path: string[];
}

/** The drafts of a new place, one for each service. */
export function usePlaceDrafts(): { r2: Draft<R2Draft>; tailscale: Draft<TailscaleDraft> } {
	const [r2, setR2] = useState<R2Draft>({
		account: "",
		bucket: "",
		prefix: "",
		keyId: "",
		secret: "",
	});
	const [tailscale, setTailscale] = useState<TailscaleDraft>({ machine: null, path: [] });
	return {
		r2: { value: r2, onChange: setR2 },
		tailscale: { value: tailscale, onChange: setTailscale },
	};
}

/** Credentials for a Cloudflare R2 bucket. The secret is stored in the OS keychain. */
export function AddR2({
	draft: { value: form, onChange: setForm },
	onAdded,
}: {
	draft: Draft<R2Draft>;
	onAdded: (id: number) => void;
}) {
	const queryClient = useQueryClient();
	const formId = useId();
	const add = useMutation({
		mutationFn: addR2Target,
		onSuccess: async (id) => {
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			onAdded(id);
		},
	});
	const missing = R2_FIELDS.find(([key]) => key !== "prefix" && form[key] === "")?.[1];
	return (
		<form
			id={formId}
			onSubmit={(e) => {
				e.preventDefault();
				add.mutate(form);
			}}
		>
			<Group title="Bucket" titleHidden>
				{R2_FIELDS.map(([key, label, type, hint, placeholder]) => (
					<FieldRow key={key} label={label} description={hint} htmlFor={`r2-${key}`}>
						<Input
							id={`r2-${key}`}
							type={type}
							placeholder={placeholder}
							value={form[key]}
							onChange={(e) => setForm({ ...form, [key]: e.target.value })}
							autoComplete="off"
							spellCheck={false}
							className="h-9"
						/>
					</FieldRow>
				))}
			</Group>
			{/* Pinned to the page's foot, outside the <form>: the button names its form. */}
			<FormFooter
				status={add.isError ? String(add.error) : missing && `${missing} is missing`}
				warn={add.isError}
			>
				<Button type="submit" form={formId} disabled={add.isPending || missing !== undefined}>
					{add.isPending ? "Checking the bucket…" : "Add bucket"}
				</Button>
			</FormFooter>
		</form>
	);
}

/** Pick a Tailscale machine, browse its Taildrive folders, and add one as a destination. */
export function AddTailscale({
	draft,
	onAdded,
}: {
	draft: Draft<TailscaleDraft>;
	onAdded: (id: number) => void;
}) {
	const queryClient = useQueryClient();
	const { machine, path } = draft.value;
	const status = useQuery({ queryKey: ["ts-status"], queryFn: tailscaleStatus });
	const tailnet = status.data?.tailnet;

	const add = useMutation({
		mutationFn: addSyncTarget,
		onSuccess: async (id) => {
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
			onAdded(id);
		},
	});

	const pick = () => {
		if (tailnet !== undefined && machine !== null && path.length > 0) {
			add.mutate({ tailnet, machine, path });
		}
	};

	return (
		<>
			<Group
				title={tailnet ? `Machines on ${tailnet}` : "Machines"}
				action={
					<Button
						size="xs"
						variant="ghost"
						disabled={status.isFetching}
						onClick={() => void status.refetch()}
					>
						<RefreshCw /> Refresh
					</Button>
				}
				rowsClassName={cn(PAGE_SIDES, "py-4")}
			>
				<div className="space-y-4">
					{status.isError && <ErrorLine>{String(status.error)}</ErrorLine>}
					<div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
						{status.data?.machines.map((m) => (
							<MachineButton
								key={m.name}
								machine={m}
								active={machine === m.name}
								onClick={() => draft.onChange({ machine: m.name, path: [] })}
							/>
						))}
					</div>
					{tailnet !== undefined && machine !== null && (
						<FolderBrowser
							tailnet={tailnet}
							machine={machine}
							path={path}
							setPath={(next) => draft.onChange({ machine, path: next })}
						/>
					)}
				</div>
			</Group>
			<FormFooter
				status={add.isError ? String(add.error) : pickedLine(machine, path)}
				warn={add.isError}
			>
				<Button
					onClick={pick}
					disabled={machine === null || path.length === 0 || add.isPending}
					{...tourTarget("tailscale-add")}
				>
					{add.isPending ? "Adding…" : "Use this folder"}
				</Button>
			</FormFooter>
		</>
	);
}

/** The folder the footer's button would add, or what is still to pick. */
function pickedLine(machine: string | null, path: string[]): string {
	if (machine === null) {
		return "Pick a machine";
	}
	return path.length === 0 ? "Pick a folder on it" : [machine, ...path].join(" / ");
}
