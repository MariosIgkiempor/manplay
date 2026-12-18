import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Folder, KeyRound, LockKeyhole, Trash2 } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { SettingLabel, UsageRing } from "#/components/destination-header.tsx";
import { removalConsequence } from "#/components/remove-destination.tsx";
import { SaveState } from "#/components/save-state.tsx";
import { SettingRow, SettingRows } from "#/components/setting-row.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Fact, Facts } from "#/components/ui/facts.tsx";
import { Input } from "#/components/ui/input.tsx";
import { type SyncTarget, targetShortName, updateSyncTarget } from "#/lib/api.ts";
import { useAutosave } from "#/lib/unsaved.tsx";

/** A text setting as a settings row: name and hint on the left, the field on the right. */
function Field({
	icon,
	label,
	hint,
	...props
}: {
	icon: ReactNode;
	label: string;
	hint?: ReactNode;
} & React.ComponentProps<typeof Input>) {
	const id = useId();
	return (
		<SettingRow
			label={
				<label htmlFor={id}>
					<SettingLabel icon={icon} title={label} hint={hint} />
				</label>
			}
		>
			<Input id={id} autoComplete="off" spellCheck={false} className="w-60" {...props} />
		</SettingRow>
	);
}

const MOVE_HINT = (
	<Facts label="Changing the folder re-uploads your library. Files at the old location stay.">
		<Fact tone="changed">Library uploads again</Fact>
		<Fact tone="kept">Old location untouched</Fact>
	</Facts>
);

const parsePath = (raw: string) =>
	raw
		.split("/")
		.map((s) => s.trim())
		.filter(Boolean);

function CredentialFields(p: {
	keyId: string;
	secret: string;
	incomplete: boolean;
	onKeyId: (v: string) => void;
	onSecret: (v: string) => void;
}) {
	return (
		<>
			<Field
				icon={<KeyRound />}
				label="Access Key ID"
				value={p.keyId}
				placeholder="Unchanged"
				onChange={(e) => p.onKeyId(e.target.value)}
			/>
			<Field
				icon={<LockKeyhole />}
				label="Secret Access Key"
				type="password"
				value={p.secret}
				placeholder="Unchanged"
				onChange={(e) => p.onSecret(e.target.value)}
				hint={
					p.incomplete
						? "Enter both the key ID and the secret to replace credentials."
						: "Leave both empty to keep the saved ones."
				}
			/>
		</>
	);
}

/** The folder as a field for a Backup, and as plain text for a Remote Library. */
function FolderRow({
	target,
	folder,
	onFolder,
}: {
	target: SyncTarget;
	folder: string;
	onFolder: (folder: string) => void;
}) {
	const r2 = target.service.kind === "r2";
	if (target.role === "remoteLibrary") {
		return (
			<SettingRow
				label={
					<SettingLabel
						icon={<Folder />}
						title={target.path.join(" / ") || "The whole bucket"}
						hint={`On ${target.machine}. To keep it elsewhere, leave and start a library there.`}
					/>
				}
			>
				{null}
			</SettingRow>
		);
	}
	const pathChanged = parsePath(folder).join("/") !== target.path.join("/");
	const format = r2 ? "Separate subfolders with /" : "The share, then subfolders, separated by /";
	return (
		<Field
			icon={<Folder />}
			label={r2 ? "Folder in bucket" : "Shared folder"}
			value={folder}
			placeholder={r2 ? "(bucket root)" : "Music / Backup"}
			onChange={(e) => onFolder(e.target.value)}
			hint={pathChanged ? MOVE_HINT : format}
		/>
	);
}

/**
 * Where a Remote Library or a Backup is kept, and an R2 bucket's keys; saved as they are typed.
 * Only a Backup's folder can change: another folder holds another library, so a Remote Library
 * moves by leaving and starting or joining one there.
 */
export function FolderSettings({ target, children }: { target: SyncTarget; children?: ReactNode }) {
	const queryClient = useQueryClient();
	const storedPath = target.path.join(" / ");
	const [folder, setFolder] = useState(storedPath);
	const [keyId, setKeyId] = useState("");
	const [secret, setSecret] = useState("");

	const save = useMutation({
		mutationFn: updateSyncTarget,
		onSuccess: async (_, sent) => {
			// Only what was sent: anything typed while saving stays to be saved next.
			if (sent.keyId !== undefined) {
				setKeyId((k) => (k === sent.keyId ? "" : k));
				setSecret((v) => (v === sent.secret ? "" : v));
			}
			await queryClient.invalidateQueries({ queryKey: ["sync-targets"] });
		},
	});

	const id = target.id;
	const r2 = target.service.kind === "r2";
	const credsChanged = r2 && (keyId.trim() !== "" || secret !== "");
	const credsIncomplete = credsChanged && (keyId.trim() === "" || secret === "");
	const autosave = useAutosave({
		label: `Settings of ${target.machine}`,
		value: { folder, keyId, secret },
		saved: { folder: storedPath, keyId: "", secret: "" },
		equal: (a, b) =>
			parsePath(a.folder).join("/") === parsePath(b.folder).join("/") &&
			a.keyId.trim() === b.keyId.trim() &&
			a.secret === b.secret,
		canSave: (v) => {
			const creds = r2 && (v.keyId.trim() !== "" || v.secret !== "");
			const partial = creds && (v.keyId.trim() === "" || v.secret === "");
			return !partial && (r2 || parsePath(v.folder).length > 0);
		},
		save: (v) => {
			const creds = r2 && (v.keyId.trim() !== "" || v.secret !== "");
			return save.mutateAsync({
				id,
				path: parsePath(v.folder),
				keyId: creds ? v.keyId : undefined,
				secret: creds ? v.secret : undefined,
			});
		},
	});

	return (
		<form
			className="space-y-3"
			onSubmit={(e) => {
				e.preventDefault();
				void autosave.flush();
			}}
		>
			<SettingRows title="Where it is kept">
				<FolderRow target={target} folder={folder} onFolder={setFolder} />
				{r2 && (
					<CredentialFields
						keyId={keyId}
						secret={secret}
						incomplete={credsIncomplete}
						onKeyId={setKeyId}
						onSecret={setSecret}
					/>
				)}
				{children}
			</SettingRows>
			<SaveState
				status={autosave.status}
				error={autosave.error}
				invalid={r2 ? "Enter both credentials to save them" : "Choose a shared folder"}
			/>
		</form>
	);
}

function RemovalFacts({ target }: { target: SyncTarget }) {
	return (
		<Facts label={removalConsequence(target)}>
			<Fact tone="lost">Backing up here</Fact>
			<Fact tone="kept">Files there</Fact>
		</Facts>
	);
}

/** Removing a Backup, as the last settings row. */
export function RemoveRow({
	target,
	onRemove,
	busy,
}: {
	target: SyncTarget;
	onRemove: () => void;
	busy: boolean;
}) {
	return (
		<SettingRow
			label={
				<SettingLabel
					icon={<Trash2 className="text-destructive" />}
					title="Remove Backup"
					hint={<RemovalFacts target={target} />}
				/>
			}
		>
			<ConfirmButton
				type="button"
				size="sm"
				variant="outline"
				className="border-destructive/40 text-destructive hover:bg-destructive/10"
				disabled={busy}
				destructive
				confirmLabel={`Remove ${targetShortName(target)}`}
				consequence={<RemovalFacts target={target} />}
				onConfirm={onRemove}
			>
				Remove
			</ConfirmButton>
		</SettingRow>
	);
}

/** How much of the library a Remote Library or a Backup holds: a ring and `1,217/1,218`, the words on hover. */
export function SyncedFigure({ synced, total }: { synced: number; total: number }) {
	const all = total > 0 && synced >= total;
	return (
		<UsageRing
			value={synced}
			total={total}
			tone="progress"
			hint={`${synced.toLocaleString()} of ${total.toLocaleString()} songs are here`}
		>
			{all ? "All songs" : `${synced.toLocaleString()}/${total.toLocaleString()}`}
		</UsageRing>
	);
}
