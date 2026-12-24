import tailwindcss from "@tailwindcss/vite";
import { tanstackStart } from "@tanstack/react-start/plugin/vite";
import viteReact from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
	clearScreen: false,
	resolve: { tsconfigPaths: true },
	server: { port: 3000, strictPort: true },
	environments: {
		client: {
			build: {
				rolldownOptions: {
					output: {
						// What the app starts with, in two files instead of one for each module that pages
						// share. `$initial` leaves out what only a page or the fake backend loads.
						// `client.tsx` stays out: it waits for the fake backend, which imports the app's
						// modules, so in one file with them each would wait for the other forever. So do
						// TanStack's packages, which import the app and would bring it along.
						codeSplitting: {
							groups: [
								{
									name: "startup-packages",
									test: /[\\/]node_modules[\\/](?!@tanstack[\\/])/,
									tags: ["$initial"],
								},
								{
									name: "startup-app",
									test: /[\\/]src[\\/](?!client\.tsx)/,
									tags: ["$initial"],
								},
							],
						},
					},
				},
			},
		},
	},
	plugins: [
		tanstackStart({
			spa: {
				enabled: true,
				prerender: { outputPath: "/index.html" },
			},
		}),
		tailwindcss(),
		viteReact(),
	],
});
