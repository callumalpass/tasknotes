import fs from "fs";
import path from "path";

function readCss(file: string): string {
	return fs.readFileSync(path.resolve(__dirname, "../../../styles", file), "utf8");
}

function extractCssBlock(css: string, selector: string): string {
	const escapedSelector = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
	const match = css.match(new RegExp(`${escapedSelector}\\s*\\{([^}]*)\\}`));
	return match?.[1] ?? "";
}

describe("Issue #1621: mobile Kanban swimlane label", () => {
	it("keeps the swimlane name bar pinned on mobile", () => {
		const bar = extractCssBlock(readCss("bases-views.css"), ".kanban-view__swimlane-label");
		const mobileBarRulesSettingPosition = ["bases-views.css", "kanban-view.css"].flatMap(file =>
			Array.from(readCss(file).matchAll(/([^{}]+)\{([^{}]*)\}/g))
				.filter(([, selector, body]) => /is-mobile/.test(selector) && /kanban-view__swimlane-label(?![\w-])/.test(selector) && /position\s*:/.test(body))
				.map(([, selector]) => selector.trim())
		);

		expect(bar).toContain("position: sticky;");
		expect(mobileBarRulesSettingPosition).toEqual([]);
	});
});
