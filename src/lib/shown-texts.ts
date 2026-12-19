import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";

/** For the wording tests: what the app's source can put on the screen. */

const SOURCE_ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Every source file of the app, relative to `src`, without tests and generated code. */
export function appSources(): string[] {
	return readdirSync(SOURCE_ROOT, { recursive: true, encoding: "utf8" })
		.map((path) => path.replaceAll("\\", "/"))
		.filter((path) => /\.tsx?$/.test(path) && !/\.test\.|^harness\/|routeTree/.test(path))
		.sort();
}

/** Every piece of text in `file` that can reach the screen: JSX text and string literals. */
export function textsOf(file: string): string[] {
	const path = `${SOURCE_ROOT}${file}`;
	const source = ts.createSourceFile(
		path,
		readFileSync(path, "utf8"),
		ts.ScriptTarget.Latest,
		false,
		ts.ScriptKind.TSX,
	);
	const texts: string[] = [];
	const visit = (node: ts.Node) => {
		// Where code comes from is not shown, e.g. `#/components/sidebar-sync.tsx`.
		if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
			return;
		}
		if (
			ts.isJsxText(node) ||
			ts.isStringLiteral(node) ||
			ts.isNoSubstitutionTemplateLiteral(node) ||
			ts.isTemplateHead(node) ||
			ts.isTemplateMiddle(node) ||
			ts.isTemplateTail(node)
		) {
			texts.push(node.text);
		}
		ts.forEachChild(node, visit);
	};
	visit(source);
	return texts;
}
