import { describe, expect, it } from "vitest";
import { pathParts } from "#/lib/path-parts.ts";

describe("pathParts", () => {
	it("splits folders, name and extension", () => {
		expect(pathParts("Bicep/Isles/02 Atlas.mp3")).toEqual({
			folders: "Bicep/Isles/",
			name: "02 Atlas",
			ext: ".mp3",
		});
	});

	it("reads Windows folders", () => {
		expect(pathParts("C:\\Music\\a.b.flac")).toEqual({
			folders: "C:\\Music\\",
			name: "a.b",
			ext: ".flac",
		});
	});

	it("a file at the top has no folders", () => {
		expect(pathParts("song.wav")).toEqual({ folders: "", name: "song", ext: ".wav" });
	});

	it("a dot in a folder or at the start of the name is not an extension", () => {
		expect(pathParts("v1.0/README")).toEqual({ folders: "v1.0/", name: "README", ext: "" });
		expect(pathParts("Music/.DS_Store")).toEqual({ folders: "Music/", name: ".DS_Store", ext: "" });
	});

	it("keeps the macOS ._ prefix in the name", () => {
		expect(pathParts("A/._song.mp3").name).toBe("._song");
	});
});
