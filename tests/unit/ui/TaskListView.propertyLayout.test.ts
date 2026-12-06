import type { BasesDropdownOption, BasesViewConfig, BasesViewRegistration } from "obsidian";
import { registerBasesTaskList } from "../../../src/bases/registration";
import { TaskListView } from "../../../src/bases/TaskListView";
import type TaskNotesPlugin from "../../../src/main";

describe("Task List property layout", () => {
	it("registers a per-view dropdown with Auto as the default", async () => {
		const registerBasesView = jest.fn<boolean, [string, BasesViewRegistration]>().mockReturnValue(true);
		const plugin = {
			registerBasesView,
			settings: {},
			app: { workspace: { iterateAllLeaves: jest.fn() } },
		} as unknown as TaskNotesPlugin;
		await expect(registerBasesTaskList(plugin)).resolves.toBe(true);

		const config = { get: () => undefined } as unknown as BasesViewConfig;
		const option = (viewType: string) => registerBasesView.mock.calls
			.find(([type]) => type === viewType)?.[1].options?.(config)
			.find((option): option is BasesDropdownOption =>
				option.type === "dropdown" && option.key === "propertyLayout"
			);

		expect(option("tasknotesTaskList")).toMatchObject({
			displayName: "Property layout",
			default: "auto",
			options: { auto: "Auto", "new-line": "Always new line", "same-line": "Always same line" },
		});
		expect(option("tasknotesKanban")).toBeUndefined();
	});

	it("replaces the layout modifier when the view rerenders and falls back to Auto", async () => {
		let propertyLayout: unknown;
		const root = document.createElement("div");
		root.className = "tn-tasknotesTaskList";
		const view = new TaskListView(
			{} as ConstructorParameters<typeof TaskListView>[0],
			document.createElement("div"),
			{ app: {}, settings: {} } as TaskNotesPlugin
		);
		Object.assign(view, {
			rootElement: root,
			itemsContainer: document.createElement("div"),
			config: { get: (key: string) => key === "propertyLayout" ? propertyLayout : undefined },
		});

		for (const [value, expected] of [
			[undefined, "tn-tasknotesTaskList"],
			["new-line", "tn-tasknotesTaskList tn-tasknotesTaskList--properties-new-line"],
			["same-line", "tn-tasknotesTaskList tn-tasknotesTaskList--properties-same-line"],
			["auto", "tn-tasknotesTaskList"],
			["same-line", "tn-tasknotesTaskList tn-tasknotesTaskList--properties-same-line"],
			["unknown", "tn-tasknotesTaskList"],
		]) {
			propertyLayout = value;
			await view.render();
			expect(root.className).toBe(expected);
		}
	});
});
