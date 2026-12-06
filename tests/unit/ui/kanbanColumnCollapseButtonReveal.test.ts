import fs from "fs";
import path from "path";

const css = fs.readFileSync(path.resolve(__dirname, "../../../styles/kanban-view.css"), "utf8");

function revealSelectors(): string[] {
	return Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g))
		.filter(([, , body]) => /opacity:\s*1\b/.test(body))
		.flatMap(([, selectors]) => selectors.split(","))
		.map((selector) => selector.trim().replace(/\s+/g, " "));
}

describe("Kanban column collapse button reveal", () => {
	const selectors = revealSelectors();

	it.each([
		["column-header", ":hover"],
		["column-header", ":focus-within"],
		["column-header-cell", ":hover"],
		["column-header-cell", ":focus-within"],
	])("shows on .kanban-view__%s%s like the add-task button", (header, state) => {
		const reveal = (control: string) =>
			`.tasknotes-plugin .kanban-view__${header}${state} .kanban-view__${control}`;

		expect(selectors).toContain(reveal("add-task-button"));
		expect(selectors).toContain(reveal("column-collapse-button"));
	});
});
