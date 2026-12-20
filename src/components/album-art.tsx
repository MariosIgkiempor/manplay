import { Music } from "lucide-react";
import { useState } from "react";
import { artUrl } from "#/lib/api.ts";
import { useArtVersion } from "#/lib/art-version.ts";
import { cn } from "#/lib/utils.ts";

interface Props {
	trackId: number;
	className?: string;
}

/** Covers drawn before: drawn again with their page, rather than in a frame after it. */
const drawn = new Set<string>();

function ArtImage({ trackId, className, version }: Props & { version: number }) {
	const [failed, setFailed] = useState(false);
	const url = `${artUrl(trackId)}?v=${version}`;
	const again = drawn.has(url);
	return (
		<div className={cn("relative aspect-square overflow-hidden bg-muted", className)}>
			{failed ? (
				<div className="flex size-full items-center justify-center text-muted-foreground">
					<Music className="size-1/3" />
				</div>
			) : (
				<img
					src={url}
					alt=""
					loading={again ? "eager" : "lazy"}
					decoding={again ? "sync" : "async"}
					onLoad={() => drawn.add(url)}
					draggable={false}
					className="size-full object-cover"
					onError={() => setFailed(true)}
				/>
			)}
		</div>
	);
}

/** Album cover with a placeholder when the track has no artwork. */
export function AlbumArt(props: Props) {
	const version = useArtVersion();
	// Keyed so the "failed" state resets when a different track or a new cover is shown.
	return <ArtImage key={`${props.trackId}:${version}`} {...props} version={version} />;
}
