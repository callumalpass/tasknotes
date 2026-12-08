import fs from "fs";
import path from "path";

const css = fs
	.readFileSync(path.resolve(__dirname, "../../../styles/kanban-view.css"), "utf8")
	.replace(/\/\*[\s\S]*?\*\//g, "");

function declarationsFor(selector: string): string {
	return Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		.filter(([, selectors]) => selectors.split(",").some((s) => s.trim().replace(/\s+/g, " ") === selector))
		.map(([, , body]) => body)
		.join("\n");
}

describe("Kanban column header background", () => {
	it("keeps a solid background on expanded column headers", () => {
		expect(declarationsFor(".tasknotes-plugin .kanban-view__column-header")).toMatch(
			/background:\s*var\(--background-secondary\)/
		);
	});

	it("lets a collapsed column's tint show through its header", () => {
		expect(
			declarationsFor(".tasknotes-plugin .kanban-view__column--collapsed .kanban-view__column-header")
		).toMatch(/background:\s*transparent/);
	});
});
