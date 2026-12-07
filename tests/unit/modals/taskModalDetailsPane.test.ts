import {
	attachTaskModalDetailsPane,
	clampTaskModalDetailsPaneWidth,
	readTaskModalDetailsPaneState,
} from "../../../src/modals/taskModalDetailsPane";
import { isMultiValueModalField } from "../../../src/modals/taskModalFieldConfig";

const labels = { collapse: "Collapse details", expand: "Expand details", resize: "Resize details" };

function setup(stored: unknown = null) {
	const storage = new Map<string, unknown>([["tasknotes-task-modal-details-pane", stored]]);
	const app = {
		loadLocalStorage: jest.fn((key: string) => storage.get(key) ?? null),
		saveLocalStorage: jest.fn((key: string, value: unknown) => storage.set(key, value)),
	};
	const layoutEl = document.createElement("div");
	const modalEl = layoutEl.createDiv();
	modalEl.getBoundingClientRect = () => ({ width: 1000 }) as DOMRect;
	const pane = modalEl.createDiv();
	const header = pane.createDiv();
	pane.createDiv({ cls: "tn-task-modal__markdown-editor--details" });
	attachTaskModalDetailsPane({ app, layoutEl, modalEl, pane, header, labels });
	const toggle = header.querySelector<HTMLButtonElement>("button");
	const resizer = pane.querySelector<HTMLElement>(".tn-task-modal__details-resizer");
	if (!toggle || !resizer) throw new Error("pane controls were not rendered");
	return { app, storage, layoutEl, pane, toggle, resizer };
}

describe("taskModalDetailsPane", () => {
	it("opens expanded when nothing was saved", () => {
		const { layoutEl, toggle } = setup();

		expect(layoutEl.classList.contains("tn-task-modal--details-collapsed")).toBe(false);
		expect(toggle.getAttribute("aria-expanded")).toBe("true");
		expect(toggle.getAttribute("aria-label")).toBe("Collapse details");
	});

	it("collapses, names the reverse action and remembers the choice", () => {
		const { app, layoutEl, toggle } = setup();

		toggle.click();

		expect(layoutEl.classList.contains("tn-task-modal--details-collapsed")).toBe(true);
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(toggle.getAttribute("aria-label")).toBe("Expand details");
		expect(app.saveLocalStorage).toHaveBeenLastCalledWith("tasknotes-task-modal-details-pane", {
			width: null,
			collapsed: true,
		});
	});

	it("restores a saved width and collapsed state", () => {
		const { layoutEl, resizer } = setup({ width: 420, collapsed: true });

		expect(layoutEl.classList.contains("tn-task-modal--details-collapsed")).toBe(true);
		expect(layoutEl.style.getPropertyValue("--tn-task-modal-details-width")).toBe("420px");
		expect(resizer.getAttribute("aria-valuenow")).toBe("420");
	});

	it("restores a saved width as saved, leaving the current window to bound it", () => {
		const { app, layoutEl, resizer } = setup({ width: 900, collapsed: false });

		expect(layoutEl.style.getPropertyValue("--tn-task-modal-details-width")).toBe("900px");
		expect(layoutEl.classList.contains("tn-task-modal--details-sized")).toBe(true);
		expect(resizer.getAttribute("aria-valuenow")).toBe("900");
		expect(app.saveLocalStorage).not.toHaveBeenCalled();
	});

	it("widens with the left arrow key and narrows with the right one", () => {
		const { pane, layoutEl, resizer } = setup();
		pane.getBoundingClientRect = () => ({ width: 400 }) as DOMRect;

		resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
		expect(layoutEl.style.getPropertyValue("--tn-task-modal-details-width")).toBe("424px");

		resizer.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
		expect(layoutEl.style.getPropertyValue("--tn-task-modal-details-width")).toBe("376px");
	});

	it("returns to the default width on double-click", () => {
		const { layoutEl, resizer } = setup({ width: 500 });

		resizer.dispatchEvent(new MouseEvent("dblclick"));

		expect(layoutEl.style.getPropertyValue("--tn-task-modal-details-width")).toBe("");
		expect(resizer.hasAttribute("aria-valuenow")).toBe(false);
		expect(layoutEl.classList.contains("tn-task-modal--details-sized")).toBe(false);
	});

	it("ignores saved values of the wrong shape", () => {
		expect(readTaskModalDetailsPaneState({ width: "wide", collapsed: "yes" })).toEqual({
			width: null,
			collapsed: false,
		});
		expect(readTaskModalDetailsPaneState(null)).toEqual({ width: null, collapsed: false });
	});

	it("keeps both the pane and the fields usable when clamping", () => {
		expect(clampTaskModalDetailsPaneWidth(100, 1000)).toBe(280);
		expect(clampTaskModalDetailsPaneWidth(900, 1000)).toBe(640);
		expect(clampTaskModalDetailsPaneWidth(900, 500)).toBe(280);
		expect(clampTaskModalDetailsPaneWidth(450.6, 1000)).toBe(451);
	});
});

describe("isMultiValueModalField", () => {
	const userFields = [
		{ id: "assignee", type: "list" },
		{ id: "maturity", type: "text" },
	];

	it("treats core list fields as multi-value and single values as not", () => {
		expect(isMultiValueModalField({ id: "contexts", fieldType: "core" })).toBe(true);
		expect(isMultiValueModalField({ id: "blocked-by", fieldType: "dependency" })).toBe(true);
		expect(isMultiValueModalField({ id: "time-estimate", fieldType: "core" })).toBe(false);
	});

	it("follows the configured type of user fields", () => {
		expect(isMultiValueModalField({ id: "assignee", fieldType: "user" }, userFields)).toBe(true);
		expect(isMultiValueModalField({ id: "maturity", fieldType: "user" }, userFields)).toBe(false);
		expect(isMultiValueModalField({ id: "missing", fieldType: "user" }, userFields)).toBe(false);
	});
});
