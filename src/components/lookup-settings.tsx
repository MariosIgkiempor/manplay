import { useId, useState } from "react";
import { BrandGlyph } from "#/components/brand-icon.tsx";
import { ErrorLine } from "#/components/page.tsx";
import { FieldRow, Group } from "#/components/screen.tsx";
import { Button } from "#/components/ui/button.tsx";
import { ConfirmButton } from "#/components/ui/confirm-button.tsx";
import { Input } from "#/components/ui/input.tsx";
import { Switch } from "#/components/ui/switch.tsx";
import { useDiscogsToken, useServices } from "#/lib/queries.ts";

/** Whether songs may be looked up online. Off until switched on, since it sends song names out. */
export function LookupSettings() {
	const services = useServices();
	const switchId = useId();
	return (
		<Group title="Tag lookup" titleHidden>
			<FieldRow
				label={
					<span className="flex items-center gap-2">
						<BrandGlyph brand="musicbrainz" />
						Look up tags on MusicBrainz
					</span>
				}
				htmlFor={switchId}
				description="Sends the title, first artist and album of songs you look up."
				align="center"
			>
				<Switch
					id={switchId}
					label="Look up tags on MusicBrainz"
					checked={services.isEnabled("lookup", false)}
					onChange={(on) => services.setEnabled("lookup", on)}
				/>
			</FieldRow>
			<DiscogsToken />
		</Group>
	);
}

/**
 * The Discogs token. With one saved, lookups ask Discogs as well, which knows the label, style
 * and cover of most dance records.
 */
function DiscogsToken() {
	const token = useDiscogsToken();
	const [typed, setTyped] = useState("");
	const inputId = useId();
	const save = () =>
		token.save.mutate(typed, {
			onSuccess: () => setTyped(""),
		});
	return (
		<FieldRow
			label={
				<span className="flex items-center gap-2">
					<BrandGlyph brand="discogs" />
					Also look on Discogs
				</span>
			}
			htmlFor={token.saved ? undefined : inputId}
			description={
				token.saved ? undefined : (
					<>
						Needs a free token from{" "}
						<span data-copyable className="break-words">
							discogs.com/settings/developers
						</span>
					</>
				)
			}
			align={token.saved ? "center" : "start"}
		>
			{token.saved ? (
				<>
					<span className="text-success text-sm">Token saved</span>
					<ConfirmButton
						variant="outline"
						size="sm"
						disabled={token.forget.isPending}
						confirmLabel="Remove the token"
						onConfirm={() => token.forget.mutate()}
					>
						Remove
					</ConfirmButton>
				</>
			) : (
				<form
					className="flex w-full items-center gap-2"
					onSubmit={(e) => {
						e.preventDefault();
						save();
					}}
				>
					<Input
						id={inputId}
						type="password"
						autoComplete="off"
						placeholder={token.reading ? "Reading…" : "Personal access token"}
						disabled={token.reading}
						value={typed}
						onChange={(e) => setTyped(e.target.value)}
					/>
					<Button
						type="submit"
						variant="outline"
						size="sm"
						disabled={typed.trim() === "" || token.save.isPending}
					>
						{token.save.isPending ? "Checking…" : "Save"}
					</Button>
				</form>
			)}
			{token.save.isError && <ErrorLine compact>{String(token.save.error)}</ErrorLine>}
		</FieldRow>
	);
}
